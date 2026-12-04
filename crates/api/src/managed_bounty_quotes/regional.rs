//! Merchant limits and fixed processor fees start in the configured settlement currency.
//! A quote retains both rate bases so later checkout and retries use identical minor units.
use super::*;
use managed_orders::{stripe_checkout::CheckoutPolicy, PriceBasis};
use std::{collections::BTreeMap, sync::LazyLock, time::Instant};
use tokio::sync::Mutex;

const UNAVAILABLE: StatusCode = StatusCode::SERVICE_UNAVAILABLE;

fn client() -> Result<reqwest::Client, StatusCode> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(7))
        .build()
        .map_err(|_| UNAVAILABLE)
}

async fn json(request: reqwest::RequestBuilder) -> Result<Value, StatusCode> {
    let mut response = request
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?
        .error_for_status()
        .map_err(|_| UNAVAILABLE)?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNAVAILABLE)? {
        if bytes.len() + chunk.len() > 256 * 1024 {
            return Err(UNAVAILABLE);
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)
}

struct MerchantCurrencies {
    account: String,
    live: bool,
    at: Instant,
    currencies: Vec<String>,
}
pub(super) async fn supports(
    state: &SharedState,
    currency: FiatCurrency,
) -> Result<(), StatusCode> {
    static CACHE: LazyLock<Mutex<Option<MerchantCurrencies>>> = LazyLock::new(|| Mutex::new(None));
    let policy = managed_payments::policy(state)?;
    let mut cache = CACHE.lock().await;
    if !cache.as_ref().is_some_and(|v| {
        v.account == policy.stripe_account_id
            && v.live == policy.livemode
            && v.at.elapsed() < Duration::from_secs(3600)
    }) {
        let http = client()?;
        let key = state.stripe_secret_key.as_deref().ok_or(UNAVAILABLE)?;
        let account = json(
            http.get("https://api.stripe.com/v1/account")
                .bearer_auth(key),
        )
        .await?;
        let country = account["country"]
            .as_str()
            .filter(|v| v.len() == 2 && v.bytes().all(|b| b.is_ascii_uppercase()))
            .ok_or(UNAVAILABLE)?;
        if account["id"] != policy.stripe_account_id || account["charges_enabled"] != true {
            return Err(UNAVAILABLE);
        }
        let spec = json(
            http.get(format!("https://api.stripe.com/v1/country_specs/{country}"))
                .bearer_auth(key),
        )
        .await?;
        if spec["id"] != country {
            return Err(UNAVAILABLE);
        }
        let currencies = serde_json::from_value(spec["supported_payment_currencies"].clone())
            .map_err(|_| UNAVAILABLE)?;
        *cache = Some(MerchantCurrencies {
            account: policy.stripe_account_id.clone(),
            live: policy.livemode,
            at: Instant::now(),
            currencies,
        });
    }
    cache
        .as_ref()
        .filter(|v| v.currencies.iter().any(|s| s == currency.code()))
        .map(|_| ())
        .ok_or(StatusCode::NOT_ACCEPTABLE)
}

pub(super) async fn market_price(currency: FiatCurrency) -> Result<ReferencePrice, StatusCode> {
    static RATES: LazyLock<Mutex<Option<(Instant, BTreeMap<String, serde_json::Number>)>>> =
        LazyLock::new(|| Mutex::new(None));
    let mut cache = RATES.lock().await;
    if !cache
        .as_ref()
        .is_some_and(|(at, _)| at.elapsed() < Duration::from_secs(900))
    {
        let value = json(client()?.get("https://open.er-api.com/v6/latest/USD")).await?;
        let updated = value["time_last_update_unix"].as_i64().ok_or(UNAVAILABLE)?;
        if value["result"] != "success"
            || value["base_code"] != "USD"
            || !(-60..=129600).contains(&(Utc::now().timestamp() - updated))
        {
            return Err(UNAVAILABLE);
        }
        *cache = Some((
            Instant::now(),
            serde_json::from_value(value["rates"].clone()).map_err(|_| UNAVAILABLE)?,
        ));
    }
    let rate = cache
        .as_ref()
        .and_then(|(_, r)| r.get(&currency.code().to_ascii_uppercase()))
        .ok_or(StatusCode::NOT_ACCEPTABLE)?;
    Ok(ReferencePrice {
        price: rate.to_string(),
        reference: "exchangerate-api-usd".into(),
    })
}

pub(super) fn basis(
    price: &ReferencePrice,
    currency: FiatCurrency,
    until: i64,
) -> Result<PriceBasis, StatusCode> {
    let mut b =
        price_basis_from_decimal(&price.price, &price.reference, until).map_err(|_| UNAVAILABLE)?;
    match currency.minor_digits() {
        0 => {
            b.minor_units_per_usdc_denominator = b
                .minor_units_per_usdc_denominator
                .checked_mul(100)
                .ok_or(UNAVAILABLE)?
        }
        3 => {
            b.minor_units_per_usdc_numerator = b
                .minor_units_per_usdc_numerator
                .checked_mul(10)
                .ok_or(UNAVAILABLE)?
        }
        _ => (),
    }
    Ok(b)
}

pub(crate) fn convert_policy(
    base: &CheckoutPolicy,
    currency: FiatCurrency,
    target: &PriceBasis,
    fixed_fee: u64,
) -> Result<(CheckoutPolicy, u64), StatusCode> {
    let mut policy = base.clone();
    let mut fields = target.reference.split(':');
    if fields.next() != Some("regional") {
        return Ok((policy, fixed_fee));
    }
    if fields.next() != Some(base.currency.code())
        || base.minimum_minor == 0
        || base.maximum_minor < base.minimum_minor
        || base.maximum_minor > 99_999_999
    {
        return Err(UNAVAILABLE);
    }
    let mut next = || {
        fields
            .next()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|v| *v > 0 && *v <= managed_orders::MAX_EXACT_INTEGER)
            .ok_or(UNAVAILABLE)
    };
    let base_n = u128::from(next()?);
    let base_d = u128::from(next()?);
    let n = u128::from(target.minor_units_per_usdc_numerator) * base_d;
    let d = u128::from(target.minor_units_per_usdc_denominator) * base_n;
    if n == 0 || d == 0 {
        return Err(UNAVAILABLE);
    }
    let convert = |v: u64, up: bool| -> Result<u64, StatusCode> {
        let value = u128::from(v).checked_mul(n).ok_or(UNAVAILABLE)?;
        u64::try_from(if up { value.div_ceil(d) } else { value / d }).map_err(|_| UNAVAILABLE)
    };
    policy.currency = currency;
    policy.adaptive_pricing = false;
    let minimum = match currency {
        FiatCurrency::Usd => 50,
        FiatCurrency::Mxn => 1000,
        _ => 1,
    };
    policy.minimum_minor = convert(base.minimum_minor, true)?.max(minimum);
    policy.maximum_minor =
        convert(base.maximum_minor, false)?.min(managed_orders::STRIPE_MAX_CARD_MINOR);
    Ok((policy, convert(fixed_fee, true)?))
}
