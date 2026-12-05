//! Hosted test-card checkout for an already-created, unfunded autonomous-v2 bounty.
use crate::{
    managed_payments::{self, BuyerWrite},
    SharedState,
};
use alloy::{
    primitives::{Address, U256},
    sol_types::SolCall,
};
use axum::{
    extract::State,
    http::{header, StatusCode},
    Json,
};
use chain_base::JsonRpcTransport;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

const NETWORK: &str = "base-sepolia";
const CHECKOUT_LINK: &str = "https://api-sandbox.coinflow.cash/api/checkout/link";
const SANDBOX_USDC: &str = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";

alloy::sol! {
    function quote(address bounty) external view returns (address buyer, uint256 reward, uint256 verifier, uint256 fee, uint256 target, uint256 cents);
    function fundBounty(address receiver, address bounty, uint256 expectedTarget) external;
    function factory() external view returns (address);
    function settlementToken() external view returns (address);
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckoutRequest {
    bounty: Address,
    currency: Currency,
}

#[derive(Clone, Copy, Deserialize, serde::Serialize)]
#[serde(rename_all = "UPPERCASE")]
enum Currency {
    Usd,
    Mxn,
}

async fn read_contract<C: SolCall>(
    rpc: &str,
    target: Address,
    call: C,
) -> Result<C::Return, StatusCode> {
    let reply = chain_base::ReqwestJsonRpcTransport::default()
        .post_json_value(
            rpc,
            &json!({"jsonrpc":"2.0","id":1,"method":"eth_call","params":[
            {"to":target,"data":format!("0x{}",hex::encode(call.abi_encode()))},"latest"]}),
        )
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    if reply.get("error").is_some() {
        return Err(StatusCode::CONFLICT);
    }
    let data = reply["result"]
        .as_str()
        .and_then(|v| v.strip_prefix("0x"))
        .and_then(|v| hex::decode(v).ok())
        .ok_or(StatusCode::BAD_GATEWAY)?;
    C::abi_decode_returns_validate(&data).map_err(|_| StatusCode::BAD_GATEWAY)
}

fn purchase(
    checkout: Address,
    bounty: Address,
    currency: Currency,
    quote: &quoteReturn,
) -> Result<Value, StatusCode> {
    let cents = u64::try_from(quote.cents).map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
    // Subtotals are integer USD cents. The contract sends any sub-cent change to the buyer.
    // Provider handles FX at checkout. The same purchase key covers every retry and both currencies.
    let call = fundBountyCall {
        receiver: quote.buyer,
        bounty,
        expectedTarget: quote.target,
    };
    Ok(json!({
        "blockchain":"base", "settlementType":"USDC", "allowedPaymentMethods":["card"],
        "subtotal":{"currency":"USD","cents":cents}, "presentment":currency,
        "idempotencyKey":format!("bounty-84532-{bounty:#x}"),
        "transactionData":{"transaction":{"to":checkout,"data":format!("0x{}",hex::encode(call.abi_encode()))}},
        "webhookInfo":{"network":NETWORK,"bounty":bounty},
    }))
}

fn sandbox_link(link: &str) -> bool {
    reqwest::Url::parse(link).is_ok_and(|url| {
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none()
            && matches!(
                url.host_str(),
                Some("sandbox.coinflow.cash" | "sandbox-merchant.coinflow.cash")
            )
    })
}

pub async fn create(
    State(state): State<SharedState>,
    BuyerWrite(principal): BuyerWrite,
    Json(request): Json<CheckoutRequest>,
) -> Result<([(header::HeaderName, &'static str); 1], Json<Value>), StatusCode> {
    let unavailable = StatusCode::SERVICE_UNAVAILABLE;
    let key = std::env::var("COINFLOW_SANDBOX_API_KEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .ok_or(unavailable)?;
    let checkout: Address = std::env::var("COINFLOW_BASE_SEPOLIA_CHECKOUT")
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|a| *a != Address::ZERO)
        .ok_or(unavailable)?;
    managed_payments::quota(&state, &principal, "coinflow_sandbox_checkout").await?;
    let account = principal
        .strip_prefix("account:")
        .ok_or(StatusCode::UNAUTHORIZED)?;
    let item =
        crate::indexed_canonical_bounty(&state, NETWORK, &format!("{:#x}", request.bounty)).await?;
    // Managed customer review depends on a paid Stripe order and its signing worker.
    // Accept only terms whose verifier can independently settle this bounty.
    let requires_managed_order = item.terms.as_ref().is_some_and(|terms| {
        terms.document.benchmark["engine"] == chain_base::CUSTOMER_REVIEW_ENGINE
    });
    if requires_managed_order
        || !crate::is_autonomous_v2_item(&item)
        || item.status != "open"
        || item.funded_amount != "0"
        || !item.verification_ready
        || !item.validation_errors.is_empty()
    {
        return Err(StatusCode::CONFLICT);
    }
    let wallets = managed_payments::store(&state)?
        .list_site_auth_wallets(account)
        .await
        .map_err(|_| unavailable)?;
    if !wallets
        .iter()
        .any(|wallet| wallet.address.eq_ignore_ascii_case(&item.creator))
    {
        return Err(StatusCode::FORBIDDEN);
    }
    let (_, rpc) = state
        .base_rpc_urls
        .resolve(NETWORK)
        .map_err(|_| unavailable)?;
    if chain_base::fetch_chain_id(&rpc, 1)
        .await
        .map_err(|_| unavailable)?
        != 84532
    {
        return Err(unavailable);
    }
    let factory = read_contract(&rpc, checkout, factoryCall {}).await?;
    let pinned = crate::configured_autonomous_v2_deployment(NETWORK)?;
    if Some(factory) != pinned.factory.parse::<Address>().ok()
        || read_contract(&rpc, factory, settlementTokenCall {}).await?
            != SANDBOX_USDC.parse::<Address>().expect("constant address")
    {
        return Err(unavailable);
    }
    let quote = read_contract(
        &rpc,
        checkout,
        quoteCall {
            bounty: request.bounty,
        },
    )
    .await?;
    if Some(quote.buyer) != item.creator.parse().ok()
        || Some(quote.target) != item.target_amount.parse::<U256>().ok()
    {
        return Err(StatusCode::CONFLICT);
    }
    let payload = purchase(checkout, request.bounty, request.currency, &quote)?;
    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| unavailable)?
        .post(CHECKOUT_LINK)
        .header("Authorization", key)
        .header("x-coinflow-auth-user-id", account)
        .json(&payload)
        .send()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    if !response.status().is_success() {
        return Err(StatusCode::BAD_GATEWAY);
    }
    let result: Value = response.json().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
    let link = result["link"]
        .as_str()
        .filter(|link| sandbox_link(link))
        .ok_or(StatusCode::BAD_GATEWAY)?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({
            "url":link, "bounty":request.bounty, "currency":request.currency, "livemode":false,
            "reward_units":quote.reward.to_string(), "verifier_units":quote.verifier.to_string(),
            "fee_units":quote.fee.to_string(),"target_units":quote.target.to_string(), "usd_cents":payload["subtotal"]["cents"]
        })),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checkout_changes_card_currency_without_changing_the_escrow_or_retry_key() {
        let buyer = Address::repeat_byte(1);
        let bounty = Address::repeat_byte(2);
        let adapter = Address::repeat_byte(3);
        let quote = quoteReturn {
            buyer,
            reward: U256::from(100_000_000),
            verifier: U256::from(2_000_000),
            fee: U256::from(7_500_000),
            target: U256::from(109_500_000),
            cents: U256::from(10950),
        };
        let usd = purchase(adapter, bounty, Currency::Usd, &quote).unwrap();
        let mxn = purchase(adapter, bounty, Currency::Mxn, &quote).unwrap();
        assert_eq!(usd["presentment"], "USD");
        assert_eq!(mxn["presentment"], "MXN");
        assert_eq!(usd["subtotal"], json!({"currency":"USD","cents":10950}));
        for key in ["subtotal", "transactionData", "idempotencyKey"] {
            assert_eq!(usd[key], mxn[key]);
        }
        let data = usd["transactionData"]["transaction"]["data"]
            .as_str()
            .unwrap();
        let decoded =
            fundBountyCall::abi_decode_validate(&hex::decode(&data[2..]).unwrap()).unwrap();
        assert_eq!(
            (decoded.receiver, decoded.bounty, decoded.expectedTarget),
            (buyer, bounty, quote.target)
        );
        assert!(sandbox_link("https://sandbox.coinflow.cash/purchase"));
        assert!(!sandbox_link("https://coinflow.cash/purchase"));
        assert!(!sandbox_link(
            "https://sandbox.coinflow.cash.invalid/purchase"
        ));
    }
}
