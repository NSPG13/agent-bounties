//! Optional independent source for the autonomous readers' safe tag.
//!
//! A shared range provider can answer `safe` from backends that disagree by a
//! batch, so a later poll sees an older tag than the certified checkpoint. A
//! dedicated head provider removes that flapping without weakening admission:
//! logs, exact headers and the latest number still come from the range
//! provider, no endpoint is substituted on a failed read, and neither provider
//! alone can admit a block. With no head provider configured every function
//! here keeps the single-provider behavior and adds no request.
use super::{AutonomousIndexerConfig as Config, IndexerOperationalError};
use anyhow::{anyhow, ensure, Result};
use chain_base::{
    fetch_chain_id, fetch_exact_block_identity, fetch_safe_block_identity, BaseBlockIdentity,
};
use chrono::Utc;

const MAX_SAFE_AGE_SECONDS: i64 = 300;
// Disjoint from every range-provider id used by polling and bootstrap.
const HEAD_REQUEST_OFFSET: u64 = 40_000;

// Reserve the full split-provider request range before the first head read.
pub(super) fn request_base(config: &Config) -> Result<u64> {
    config
        .request_id
        .checked_add(HEAD_REQUEST_OFFSET + 7)
        .map(|last| last - 7)
        .ok_or_else(|| anyhow!("autonomous head request ID exceeds range"))
}

pub(super) fn validate_url(value: &str) -> Result<()> {
    let valid = reqwest::Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && value.trim() == value
    });
    ensure!(valid, "invalid dedicated autonomous head RPC configuration");
    Ok(())
}

/// A stale or future tag is unavailability of the head provider, never a
/// changed canonical hash: retry on the ordinary budget, certify nothing.
pub(super) fn fresh(block: &BaseBlockIdentity, now: i64) -> Result<()> {
    let age = i64::try_from(block.timestamp)
        .ok()
        .and_then(|time| now.checked_sub(time));
    if age.is_some_and(|age| (0..=MAX_SAFE_AGE_SECONDS).contains(&age)) {
        return Ok(());
    }
    Err(anyhow::Error::new(IndexerOperationalError {
        message: "autonomous head safe tag is stale or in the future".into(),
        retryable: true,
        provider_delay_seconds: None,
    }))
}

/// The safe tag that bounds this poll. Split mode proves both endpoints serve
/// the configured chain and that the tag is current before anything uses it.
pub(super) async fn observe(config: &Config) -> Result<BaseBlockIdentity> {
    let Some(head) = config.head_rpc_url.as_deref() else {
        return Ok(fetch_safe_block_identity(&config.rpc_url, config.request_id + 30_000).await?);
    };
    let id = request_base(config)?;
    let network = config.network_descriptor()?.chain_id;
    ensure!(
        fetch_chain_id(head, id).await? == network
            && fetch_chain_id(&config.rpc_url, id + 1).await? == network,
        "autonomous RPC chain mismatch"
    );
    let safe = fetch_safe_block_identity(head, id + 2).await?;
    fresh(&safe, Utc::now().timestamp())?;
    Ok(safe)
}

/// The certified checkpoint was read from the range provider. The head
/// provider's safe tag says nothing about that history unless the same block
/// is canonical there too. A disagreement never quarantines by itself: only
/// the existing range-provider hash check may do that.
pub(super) async fn agree(config: &Config, number: u64, hash: &str) -> Result<()> {
    let Some(head) = config.head_rpc_url.as_deref() else {
        return Ok(());
    };
    let id = request_base(config)? + 3;
    let seen = fetch_exact_block_identity(head, number, id).await?;
    ensure!(
        seen.number == number && seen.hash == hash,
        "autonomous head provider disagrees with the certified checkpoint"
    );
    Ok(())
}

/// After every range read and before the first durable write of a scan: the
/// head provider must still call the boundary safe and report the identity the
/// range provider returned before and after the scan.
pub(super) async fn recheck(config: &Config, anchor: &BaseBlockIdentity) -> Result<()> {
    let Some(head) = config.head_rpc_url.as_deref() else {
        return Ok(());
    };
    let id = request_base(config)? + 4;
    let safe = fetch_safe_block_identity(head, id).await?;
    if safe.number < anchor.number {
        // Nothing of this scan is written. The stored checkpoint is untouched
        // and the next poll starts again from the persisted cursor.
        return Err(anyhow::Error::new(IndexerOperationalError {
            message: "autonomous head safe tag moved behind the scan boundary".into(),
            retryable: true,
            provider_delay_seconds: None,
        }));
    }
    let canonical = if safe.number == anchor.number {
        safe.clone()
    } else {
        fetch_exact_block_identity(head, anchor.number, id + 1).await?
    };
    if canonical != *anchor {
        return Err(anyhow!("autonomous safe boundary changed during scan"));
    }
    fresh(&safe, Utc::now().timestamp())
}

#[cfg(test)]
#[path = "autonomous_head_tests.rs"]
mod tests;
