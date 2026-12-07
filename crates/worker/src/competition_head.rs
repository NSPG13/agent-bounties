//! Optional independent source for the Beta3 safe tag. Logs always come
//! from the range provider. No endpoint is substituted on a failed read.
use super::OpenCompetitionV2IndexerConfig as Config;
use anyhow::{ensure, Result};
use chain_base::{
    fetch_chain_id, fetch_exact_block_identity, fetch_safe_block_identity, BaseBlockIdentity,
};
use chrono::Utc;

pub(super) fn validate_url(value: &str) -> Result<()> {
    let valid = reqwest::Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && value.trim() == value
    });
    ensure!(valid, "invalid dedicated Beta3 head RPC configuration");
    Ok(())
}

fn fresh(block: &BaseBlockIdentity, now: i64) -> Result<()> {
    let age = now.checked_sub(i64::try_from(block.timestamp)?);
    ensure!(
        age.is_some_and(|a| (0..=300).contains(&a)),
        "Beta3 safe head stale or in future"
    );
    Ok(())
}

pub(super) async fn observe(config: &Config, latest: u64) -> Result<BaseBlockIdentity> {
    let range = &config.rpc_url;
    let head = config.head_rpc_url.as_ref().unwrap_or(range);
    let id = config.request_id;
    let split = config.head_rpc_url.is_some();
    if split {
        let network = config.network_descriptor()?.chain_id;
        ensure!(
            fetch_chain_id(head, id + 80_000).await? == network
                && fetch_chain_id(range, id + 80_001).await? == network,
            "Beta3 RPC chain mismatch"
        );
    }
    let safe = fetch_safe_block_identity(head, id + 1).await?;
    let n = safe.number.min(latest.saturating_sub(config.confirmations));
    if split {
        fresh(&safe, Utc::now().timestamp())?;
    }
    let boundary = if n == safe.number {
        safe
    } else {
        fetch_exact_block_identity(head, n, id + 2).await?
    };
    if split {
        ensure!(
            boundary.number == n
                && fetch_exact_block_identity(range, n, id + 80_002).await? == boundary,
            "Beta3 safe boundary mismatch"
        );
        fresh(&boundary, Utc::now().timestamp())?;
    }
    Ok(boundary)
}

pub(super) async fn recheck(config: &Config, anchor: &BaseBlockIdentity) -> Result<()> {
    let Some(head) = config.head_rpc_url.as_ref() else {
        return Ok(());
    };
    let id = config.request_id + 80_003;
    let safe = fetch_safe_block_identity(head, id).await?;
    ensure!(safe.number >= anchor.number, "Beta3 safe head regressed");
    let canonical = if safe.number == anchor.number {
        safe.clone()
    } else {
        fetch_exact_block_identity(head, anchor.number, id + 1).await?
    };
    ensure!(
        canonical == *anchor
            && fetch_exact_block_identity(&config.rpc_url, anchor.number, id + 2).await? == *anchor,
        "Beta3 safe boundary changed during scan"
    );
    let now = Utc::now().timestamp();
    fresh(&safe, now)?;
    fresh(anchor, now)
}

#[test]
fn explicit_head_requires_https_and_fresh_nonfuture_time() {
    assert!(validate_url("https://base.example/rpc").is_ok());
    for bad in [
        "",
        "http://base.example",
        "https://user@base.example",
        "https://base.example/#secret",
        " https://base.example",
    ] {
        assert!(validate_url(bad).is_err());
    }
    let block = BaseBlockIdentity {
        number: 10,
        hash: format!("0x{:064x}", 10),
        timestamp: 1000,
    };
    for (now, ok) in [(999, false), (1000, true), (1300, true), (1301, false)] {
        assert_eq!(fresh(&block, now).is_ok(), ok);
    }
}
