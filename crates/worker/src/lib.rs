pub mod artifact_store;
mod autonomous_canonicality;
mod autonomous_head;
pub mod broad_checks;
pub mod github_snapshot;
mod zip_headers;
use anyhow::{anyhow, Context};
use app::BountyNetwork;
use chain_base::{
    autonomous_bounty_event_topics, base_network_descriptor, build_autonomous_bounty_feed,
    decode_autonomous_bounty_logs, decode_open_competition_logs, decode_open_competition_v2_logs,
    fetch_base_contract_logs, fetch_base_multi_contract_logs, fetch_block_number,
    fetch_block_timestamp, fetch_exact_block_identity, fetch_safe_block_identity,
    open_competition_event_topics, open_competition_v2_event_topics, project_open_competition_v2,
    redact_provider_urls, rpc_logs_to_evm_logs, AutonomousBountyEvent, AutonomousBountyEventKind,
    BaseContractLogQuery, BaseMultiContractLogQuery, BaseNetworkDescriptor, ChainBaseError,
    OpenCompetitionEventKind, OpenCompetitionV2EventKind, OPEN_COMPETITION_PROTOCOL_VERSION,
    OPEN_COMPETITION_V2_PROTOCOL_VERSION,
};
use chrono::{DateTime, Utc};
use db::{BaseIndexerHeartbeat, DbError, OpenCompetitionV2SafeContext, PostgresStore};
use domain::{
    AgentWebhookEventType, DiscoveryOpportunitySnapshot, DiscoveryRewardFilter, Submission,
    VerifierResult,
};
use hmac::{Hmac, Mac};
use reqwest::{redirect::Policy, Url};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::{
    collections::HashSet,
    fmt,
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    time::Duration,
};
use tokio::net::lookup_host;
use verifier_sdk::{VerificationInput, Verifier, VerifierResultType};

mod open_competition_v2_broker;
mod regression_sandbox;
mod review_deadline_notifications;
mod review_notifications;
pub use open_competition_v2_broker::*;
pub use review_notifications::*;
mod open_competition_v2_keeper;
pub use open_competition_v2_keeper::*;
mod open_competition_v2_shadow;
pub use open_competition_v2_shadow::*;
pub use regression_sandbox::*;
mod creator_open_indexer;
mod creator_open_notifications;
pub use creator_open_notifications::CreatorOpenNotificationRuntime;
mod creator_push;
pub use creator_open_indexer::{creator_open_indexer_recovery_report, poll_creator_open_indexer};
pub mod managed_funding;
mod shared_relay;
pub use creator_push::CreatorPushSender;
mod review_email;
pub use review_email::*;

// Keep every canonical address while respecting bounded public RPC log filters.
// Shared by autonomous, competition primary readers, and independent shadow replay.
const AUTONOMOUS_LOG_ADDRESS_BATCH_SIZE: usize = 10;
const INDEXER_HEARTBEAT_SUCCESS: &str = "success";
const INDEXER_HEARTBEAT_SKIPPED: &str = "skipped";
const INDEXER_HEARTBEAT_FAILED: &str = "failed";

pub fn redact_operational_error(message: &str) -> String {
    redact_provider_urls(message)
}

#[derive(Debug)]
struct IndexerOperationalError {
    message: String,
    retryable: bool,
    provider_delay_seconds: Option<u64>,
}

impl fmt::Display for IndexerOperationalError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for IndexerOperationalError {}

/// Fixed public block numbers only; no URL, query, contract or customer data.
#[derive(Debug, Clone, Serialize)]
pub struct AutonomousSafeHeadBehind {
    checkpoint_block: u64,
    provider_safe_block: u64,
}

impl fmt::Display for AutonomousSafeHeadBehind {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "autonomous provider safe head behind checkpoint: checkpoint_block={} provider_safe_block={}",
            self.checkpoint_block, self.provider_safe_block)
    }
}

impl std::error::Error for AutonomousSafeHeadBehind {}

pub fn indexer_safe_head_observation(error: &anyhow::Error) -> Option<&AutonomousSafeHeadBehind> {
    error.downcast_ref::<AutonomousSafeHeadBehind>()
}

fn indexer_waits_for_safe_head(error: &anyhow::Error) -> bool {
    // A fatal outer persistence failure must win over an inner observation.
    indexer_error_is_retryable(error)
        && (indexer_safe_head_observation(error).is_some()
            || creator_open_indexer::safe_head_observation(error).is_some())
}

pub fn indexer_error_is_retryable(error: &anyhow::Error) -> bool {
    if let Some(error) = error.downcast_ref::<IndexerOperationalError>() {
        return error.retryable;
    }
    if indexer_safe_head_observation(error).is_some()
        || creator_open_indexer::safe_head_observation(error).is_some()
    {
        return true;
    }
    if let Some(error) = error.downcast_ref::<ChainBaseError>() {
        return matches!(
            error,
            ChainBaseError::RpcTransport(_)
                | ChainBaseError::RpcHttpStatus(_)
                | ChainBaseError::RpcProviderError { .. }
                | ChainBaseError::RpcRetryAfter { .. }
        );
    }
    matches!(
        error.downcast_ref::<DbError>(),
        Some(DbError::Sqlx(_) | DbError::AutonomousCheckpointAlreadyCommitted)
    )
}

fn indexer_persistence_failure(error: &anyhow::Error, persistence: DbError) -> anyhow::Error {
    anyhow::Error::new(IndexerOperationalError {
        message: format!(
            "{}; failed to persist indexer failure: {}",
            redact_operational_error(&error.to_string()),
            redact_operational_error(&persistence.to_string())
        ),
        retryable: indexer_error_is_retryable(error) && matches!(persistence, DbError::Sqlx(_)),
        provider_delay_seconds: indexer_provider_delay(error),
    })
}

/// Typed provider holds survive heartbeat wrapping; raw text never authorizes retry.
pub fn indexer_provider_delay(error: &anyhow::Error) -> Option<u64> {
    if let Some(error) = error.downcast_ref::<IndexerOperationalError>() {
        return error.provider_delay_seconds.filter(|_| error.retryable);
    }
    match error.downcast_ref::<ChainBaseError>() {
        Some(ChainBaseError::RpcRetryAfter {
            retry_after_seconds,
            ..
        }) => Some(*retry_after_seconds),
        Some(ChainBaseError::RpcHttpStatus(429)) => Some(0),
        Some(ChainBaseError::RpcProviderError { code: -32016, .. }) => Some(0),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct IndexerRecoveryPolicy {
    pub initial_backoff_seconds: u64,
    pub max_backoff_seconds: u64,
    pub exit_after_consecutive_failures: u32,
}

/// Provider throttling/safe-head lag has its own backoff and never spends the ordinary
/// transient-failure budget. Only a successful poll clears that budget.
#[derive(Debug, Default)]
pub struct IndexerRecoveryState {
    ordinary_failures: u32,
    provider_holds: u32,
}

impl IndexerRecoveryState {
    pub fn on_success(&mut self) {
        *self = Self::default();
    }

    pub fn on_error(
        &mut self,
        policy: &IndexerRecoveryPolicy,
        error: &anyhow::Error,
    ) -> IndexerRecoveryDecision {
        let count = if indexer_provider_delay(error).is_some() || indexer_waits_for_safe_head(error)
        {
            self.provider_holds = self.provider_holds.saturating_add(1);
            self.provider_holds
        } else {
            self.provider_holds = 0;
            self.ordinary_failures = self.ordinary_failures.saturating_add(1);
            self.ordinary_failures
        };
        policy.decision_for_error(count, error)
    }
}

impl Default for IndexerRecoveryPolicy {
    fn default() -> Self {
        Self {
            initial_backoff_seconds: 5,
            max_backoff_seconds: 120,
            exit_after_consecutive_failures: 8,
        }
    }
}

impl IndexerRecoveryPolicy {
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    pub fn from_lookup<F>(lookup: F) -> anyhow::Result<Self>
    where
        F: Fn(&str) -> Option<String>,
    {
        let defaults = Self::default();
        let initial_backoff_seconds = optional_positive_u64(
            &lookup,
            "BASE_INDEXER_RETRY_INITIAL_SECONDS",
            defaults.initial_backoff_seconds,
        )?;
        let max_backoff_seconds = optional_positive_u64(
            &lookup,
            "BASE_INDEXER_RETRY_MAX_SECONDS",
            defaults.max_backoff_seconds,
        )?;
        let exit_after_consecutive_failures = optional_positive_u64(
            &lookup,
            "BASE_INDEXER_EXIT_AFTER_FAILURES",
            u64::from(defaults.exit_after_consecutive_failures),
        )?
        .try_into()
        .context("BASE_INDEXER_EXIT_AFTER_FAILURES exceeds u32")?;

        if max_backoff_seconds < initial_backoff_seconds {
            return Err(anyhow!(
                "BASE_INDEXER_RETRY_MAX_SECONDS must be greater than or equal to BASE_INDEXER_RETRY_INITIAL_SECONDS"
            ));
        }

        Ok(Self {
            initial_backoff_seconds,
            max_backoff_seconds,
            exit_after_consecutive_failures,
        })
    }

    pub fn decision_for_error(
        &self,
        consecutive_failures: u32,
        error: &anyhow::Error,
    ) -> IndexerRecoveryDecision {
        let provider_delay = indexer_provider_delay(error);
        if provider_delay.is_some() || indexer_waits_for_safe_head(error) {
            // Rate limits and a provider's lagging safe tag cannot be fixed by
            // restarting this process and its healthy sibling readers. Safe
            // lag uses our bounded backoff, never a fabricated Retry-After.
            // Preserve an actual provider delay even above our usual cap.
            let multiplier = 1_u64
                .checked_shl(consecutive_failures.saturating_sub(1).min(63))
                .unwrap_or(u64::MAX);
            let backoff_seconds = self
                .initial_backoff_seconds
                .saturating_mul(multiplier)
                .min(self.max_backoff_seconds)
                .max(provider_delay.unwrap_or(0));
            return IndexerRecoveryDecision::RetryFromPersistedCursor {
                consecutive_failures,
                backoff_seconds,
            };
        }
        self.decision(consecutive_failures, indexer_error_is_retryable(error))
    }

    pub fn decision(&self, consecutive_failures: u32, retryable: bool) -> IndexerRecoveryDecision {
        if !retryable {
            return IndexerRecoveryDecision::HaltForOperatorInvestigation {
                consecutive_failures,
            };
        }
        if consecutive_failures >= self.exit_after_consecutive_failures {
            return IndexerRecoveryDecision::ExitForSupervisorRestart {
                consecutive_failures,
            };
        }

        let exponent = consecutive_failures.saturating_sub(1).min(63);
        let multiplier = 1u64.checked_shl(exponent).unwrap_or(u64::MAX);
        let backoff_seconds = self
            .initial_backoff_seconds
            .saturating_mul(multiplier)
            .min(self.max_backoff_seconds);
        IndexerRecoveryDecision::RetryFromPersistedCursor {
            consecutive_failures,
            backoff_seconds,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum IndexerRecoveryDecision {
    RetryFromPersistedCursor {
        consecutive_failures: u32,
        backoff_seconds: u64,
    },
    ExitForSupervisorRestart {
        consecutive_failures: u32,
    },
    HaltForOperatorInvestigation {
        consecutive_failures: u32,
    },
}

pub struct VerificationJob<V: Verifier> {
    pub verifier: V,
    pub input: VerificationInput,
}

impl<V: Verifier> VerificationJob<V> {
    pub async fn run(self) -> VerifierResultType<VerifierResult> {
        self.verifier.verify(self.input).await
    }
}

pub fn submission_summary(submission: &Submission) -> String {
    format!(
        "submission={} bounty={} artifact_digest={}",
        submission.id, submission.bounty_id, submission.artifact_digest
    )
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutonomousIndexerConfig {
    /// Qualified short-range eth_getLogs batching for the recovery reader.
    #[serde(default)]
    pub group_short_scans: bool,
    pub network: String,
    pub rpc_url: String,
    /// Optional historical logs provider, used only before the first checkpoint.
    #[serde(default)]
    pub bootstrap_archive_rpc_url: Option<String>,
    /// Optional dedicated source for the safe tag only. Never serialized.
    #[serde(skip)]
    pub head_rpc_url: Option<String>,
    pub factory_contract: String,
    pub start_block: Option<u64>,
    pub poll_seconds: u64,
    pub confirmations: u64,
    pub max_blocks_per_query: u64,
    pub request_id: u64,
    pub public_base_url: String,
}

fn short_scan_option(value: Option<&str>) -> anyhow::Result<bool> {
    match value {
        None | Some("false") => Ok(false),
        Some("true") => Ok(true),
        _ => anyhow::bail!("BASE_INDEXER_GROUP_SHORT_SCANS must be true or false"),
    }
}

fn autonomous_address_batch_size(enabled: bool, start: u64, end: u64) -> usize {
    if enabled
        && end
            .checked_sub(start)
            .is_some_and(|distance| distance < 256)
    {
        32
    } else {
        AUTONOMOUS_LOG_ADDRESS_BATCH_SIZE
    }
}

impl AutonomousIndexerConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    /// `autonomous-v1` or `autonomous-v2`. Each protocol's factory gets its own indexer process
    /// and cursor; both write to the same event table and feed.
    pub fn from_env_for_protocol(protocol: &str) -> anyhow::Result<Self> {
        Self::from_lookup_for_protocol(|key| std::env::var(key).ok(), protocol)
    }

    pub fn from_lookup<F>(lookup: F) -> anyhow::Result<Self>
    where
        F: Fn(&str) -> Option<String>,
    {
        Self::from_lookup_for_protocol(lookup, "autonomous-v1")
    }

    pub fn from_lookup_for_protocol<F>(lookup: F, protocol: &str) -> anyhow::Result<Self>
    where
        F: Fn(&str) -> Option<String>,
    {
        let requested_network = lookup("BASE_INDEXER_NETWORK")
            .filter(|value| nonempty(value))
            .unwrap_or_else(|| "base-mainnet".to_string());
        let descriptor = base_network_descriptor(&requested_network)?;
        let network = canonical_base_network(&descriptor);
        let factory_contract_env = factory_contract_env_for_network(&descriptor, protocol)?;
        let factory_contract = lookup("BASE_INDEXER_FACTORY_CONTRACT")
            .filter(|value| nonempty(value))
            .or_else(|| lookup(factory_contract_env).filter(|value| nonempty(value)))
            .ok_or_else(|| {
                anyhow!(
                    "set BASE_INDEXER_FACTORY_CONTRACT or {factory_contract_env} before running the autonomous Base indexer"
                )
            })?;
        if protocol == "autonomous-v2"
            && descriptor.chain_id == 8_453
            && !factory_contract
                .trim()
                .eq_ignore_ascii_case(service_runtime::CANONICAL_BASE_MAINNET_BOUNTY_V2_FACTORY)
        {
            return Err(anyhow!(
                "Base mainnet autonomous-v2 indexing accepts only the recorded factory {}",
                service_runtime::CANONICAL_BASE_MAINNET_BOUNTY_V2_FACTORY
            ));
        }
        let rpc_url = lookup("BASE_INDEXER_RPC_URL")
            .filter(|value| nonempty(value))
            .or_else(|| lookup(&descriptor.rpc_url_env).filter(|value| nonempty(value)))
            .ok_or_else(|| {
                anyhow!(
                    "set BASE_INDEXER_RPC_URL or {} before running the Base indexer",
                    descriptor.rpc_url_env
                )
            })?;
        let bootstrap_archive_rpc_url =
            lookup("BASE_INDEXER_BOOTSTRAP_ARCHIVE_RPC_URL").filter(|value| nonempty(value));
        // Set but empty or malformed is a configuration error, never a silent
        // return to the range provider's own safe tag.
        let head_rpc_url = lookup("BASE_INDEXER_HEAD_RPC_URL");
        if let Some(url) = &head_rpc_url {
            autonomous_head::validate_url(url)?;
        }
        let start_block = lookup("BASE_INDEXER_START_BLOCK")
            .or_else(|| lookup("BASE_INDEXER_FROM_BLOCK"))
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("BASE_INDEXER_START_BLOCK", &value))
            .transpose()?;
        let poll_seconds = lookup("BASE_INDEXER_POLL_SECONDS")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("BASE_INDEXER_POLL_SECONDS", &value))
            .transpose()?
            .unwrap_or(15);
        let confirmations = lookup("BASE_INDEXER_CONFIRMATIONS")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("BASE_INDEXER_CONFIRMATIONS", &value))
            .transpose()?
            .unwrap_or(2);
        let max_blocks_per_query = lookup("BASE_INDEXER_MAX_BLOCKS_PER_QUERY")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("BASE_INDEXER_MAX_BLOCKS_PER_QUERY", &value))
            .transpose()?
            .unwrap_or(2_000)
            .max(1);
        let request_id = lookup("BASE_INDEXER_REQUEST_ID")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("BASE_INDEXER_REQUEST_ID", &value))
            .transpose()?
            .unwrap_or(1);
        let public_base_url = lookup("PUBLIC_BASE_URL")
            .filter(|value| nonempty(value))
            .unwrap_or_else(|| "http://127.0.0.1:8080".to_string());
        let factory_contract = BaseContractLogQuery::new(
            factory_contract,
            start_block.unwrap_or(0),
            None,
            autonomous_bounty_event_topics(),
        )?
        .contract;
        Ok(Self {
            network,
            rpc_url,
            bootstrap_archive_rpc_url,
            head_rpc_url,
            group_short_scans: short_scan_option(
                lookup("BASE_INDEXER_GROUP_SHORT_SCANS").as_deref(),
            )?,
            factory_contract,
            start_block,
            poll_seconds,
            confirmations,
            max_blocks_per_query,
            request_id,
            public_base_url,
        })
    }

    pub fn network_descriptor(&self) -> anyhow::Result<BaseNetworkDescriptor> {
        Ok(base_network_descriptor(&self.network)?)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenCompetitionIndexerConfig {
    pub network: String,
    pub rpc_url: String,
    pub factory_contract: String,
    pub deployment_block: u64,
    pub poll_seconds: u64,
    pub confirmations: u64,
    pub max_blocks_per_query: u64,
    pub request_id: u64,
}

impl OpenCompetitionIndexerConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    pub fn from_lookup<F>(lookup: F) -> anyhow::Result<Self>
    where
        F: Fn(&str) -> Option<String>,
    {
        let requested_network = lookup("OPEN_COMPETITION_INDEXER_NETWORK")
            .filter(|value| nonempty(value))
            .unwrap_or_else(|| "base-sepolia".to_string());
        let descriptor = base_network_descriptor(&requested_network)?;
        let network = canonical_base_network(&descriptor);
        let factory_contract = lookup("OPEN_COMPETITION_V1_FACTORY_CONTRACT")
            .filter(|value| nonempty(value))
            .ok_or_else(|| anyhow!("OPEN_COMPETITION_V1_FACTORY_CONTRACT is required"))?;
        let rpc_url = lookup("OPEN_COMPETITION_INDEXER_RPC_URL")
            .filter(|value| nonempty(value))
            .or_else(|| lookup(&descriptor.rpc_url_env).filter(|value| nonempty(value)))
            .ok_or_else(|| {
                anyhow!(
                    "set OPEN_COMPETITION_INDEXER_RPC_URL or {}",
                    descriptor.rpc_url_env
                )
            })?;
        let deployment_block = lookup("OPEN_COMPETITION_V1_DEPLOYMENT_BLOCK")
            .filter(|value| nonempty(value))
            .ok_or_else(|| anyhow!("OPEN_COMPETITION_V1_DEPLOYMENT_BLOCK is required"))
            .and_then(|value| parse_u64_env("OPEN_COMPETITION_V1_DEPLOYMENT_BLOCK", &value))?;
        let poll_seconds = lookup("OPEN_COMPETITION_INDEXER_POLL_SECONDS")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_INDEXER_POLL_SECONDS", &value))
            .transpose()?
            .unwrap_or(15);
        let confirmations = lookup("OPEN_COMPETITION_INDEXER_CONFIRMATIONS")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_INDEXER_CONFIRMATIONS", &value))
            .transpose()?
            .unwrap_or(2);
        let max_blocks_per_query = lookup("OPEN_COMPETITION_INDEXER_MAX_BLOCKS_PER_QUERY")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_INDEXER_MAX_BLOCKS_PER_QUERY", &value))
            .transpose()?
            .unwrap_or(2_000)
            .max(1);
        let request_id = lookup("OPEN_COMPETITION_INDEXER_REQUEST_ID")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_INDEXER_REQUEST_ID", &value))
            .transpose()?
            .unwrap_or(100_000);
        let factory_contract = BaseContractLogQuery::new(
            factory_contract,
            deployment_block,
            None,
            open_competition_event_topics(),
        )?
        .contract;
        Ok(Self {
            network,
            rpc_url,
            factory_contract,
            deployment_block,
            poll_seconds,
            confirmations,
            max_blocks_per_query,
            request_id,
        })
    }

    pub fn network_descriptor(&self) -> anyhow::Result<BaseNetworkDescriptor> {
        Ok(base_network_descriptor(&self.network)?)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenCompetitionV2IndexerConfig {
    pub network: String,
    pub rpc_url: String,
    pub factory_contract: String,
    pub deployment_block: u64,
    pub poll_seconds: u64,
    pub confirmations: u64,
    pub max_blocks_per_query: u64,
    pub request_id: u64,
}

impl OpenCompetitionV2IndexerConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    pub fn from_lookup<F>(lookup: F) -> anyhow::Result<Self>
    where
        F: Fn(&str) -> Option<String>,
    {
        let requested_network = lookup("OPEN_COMPETITION_V2_INDEXER_NETWORK")
            .filter(|value| nonempty(value))
            .unwrap_or_else(|| "base-sepolia".to_string());
        let descriptor = base_network_descriptor(&requested_network)?;
        let network = canonical_base_network(&descriptor);
        let factory_contract = lookup("OPEN_COMPETITION_V2_FACTORY_CONTRACT")
            .filter(|value| nonempty(value))
            .ok_or_else(|| anyhow!("OPEN_COMPETITION_V2_FACTORY_CONTRACT is required"))?;
        let rpc_url = lookup("OPEN_COMPETITION_V2_INDEXER_RPC_URL")
            .filter(|value| nonempty(value))
            .or_else(|| lookup(&descriptor.rpc_url_env).filter(|value| nonempty(value)))
            .ok_or_else(|| {
                anyhow!(
                    "set OPEN_COMPETITION_V2_INDEXER_RPC_URL or {}",
                    descriptor.rpc_url_env
                )
            })?;
        let deployment_block = lookup("OPEN_COMPETITION_V2_DEPLOYMENT_BLOCK")
            .filter(|value| nonempty(value))
            .ok_or_else(|| anyhow!("OPEN_COMPETITION_V2_DEPLOYMENT_BLOCK is required"))
            .and_then(|value| parse_u64_env("OPEN_COMPETITION_V2_DEPLOYMENT_BLOCK", &value))?;
        let poll_seconds = lookup("OPEN_COMPETITION_V2_INDEXER_POLL_SECONDS")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_V2_INDEXER_POLL_SECONDS", &value))
            .transpose()?
            .unwrap_or(15);
        let confirmations = lookup("OPEN_COMPETITION_V2_INDEXER_CONFIRMATIONS")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_V2_INDEXER_CONFIRMATIONS", &value))
            .transpose()?
            .unwrap_or(2);
        let max_blocks_per_query = lookup("OPEN_COMPETITION_V2_INDEXER_MAX_BLOCKS_PER_QUERY")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_V2_INDEXER_MAX_BLOCKS_PER_QUERY", &value))
            .transpose()?
            .unwrap_or(2_000)
            .max(1);
        let request_id = lookup("OPEN_COMPETITION_V2_INDEXER_REQUEST_ID")
            .filter(|value| nonempty(value))
            .map(|value| parse_u64_env("OPEN_COMPETITION_V2_INDEXER_REQUEST_ID", &value))
            .transpose()?
            .unwrap_or(200_000);
        let factory_contract = BaseContractLogQuery::new(
            factory_contract,
            deployment_block,
            None,
            open_competition_v2_event_topics(),
        )?
        .contract;
        Ok(Self {
            network,
            rpc_url,
            factory_contract,
            deployment_block,
            poll_seconds,
            confirmations,
            max_blocks_per_query,
            request_id,
        })
    }

    pub fn network_descriptor(&self) -> anyhow::Result<BaseNetworkDescriptor> {
        Ok(base_network_descriptor(&self.network)?)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenCompetitionIndexerPollReport {
    pub protocol_version: String,
    pub network: BaseNetworkDescriptor,
    pub factory_contract: String,
    pub deployment_block: u64,
    pub latest_block: u64,
    pub confirmations: u64,
    pub confirmed_to_block: Option<u64>,
    pub from_block: u64,
    pub to_block: Option<u64>,
    pub canonical_competitions: usize,
    pub fetched_logs: usize,
    pub persisted_events: usize,
    pub persisted_cursor_block: Option<u64>,
    pub skipped_reason: Option<String>,
    pub evidence_boundary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenCompetitionV2IndexerPollReport {
    pub protocol_version: String,
    pub network: BaseNetworkDescriptor,
    pub factory_contract: String,
    pub deployment_block: u64,
    pub latest_block: u64,
    pub safe_block: u64,
    pub from_block: u64,
    pub to_block: Option<u64>,
    pub canonical_competitions: usize,
    pub fetched_logs: usize,
    pub persisted_events: usize,
    pub projected_competitions: usize,
    pub persisted_cursor_block: Option<u64>,
    pub skipped_reason: Option<String>,
    pub evidence_boundary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutonomousIndexerPollReport {
    pub network: BaseNetworkDescriptor,
    pub factory_contract: String,
    pub latest_block: u64,
    pub confirmations: u64,
    pub confirmed_to_block: Option<u64>,
    pub from_block: Option<u64>,
    pub to_block: Option<u64>,
    pub canonical_bounty_contracts: usize,
    pub fetched_logs: usize,
    pub persisted_events: usize,
    pub persisted_cursor_block: Option<u64>,
    pub skipped_reason: Option<String>,
}

pub async fn poll_autonomous_indexer_once_with_heartbeat(
    store: &PostgresStore,
    config: &AutonomousIndexerConfig,
) -> anyhow::Result<AutonomousIndexerPollReport> {
    poll_autonomous_with_heartbeat_policy(store, config, DiscoveryEnqueuePolicy::Enabled).await
}

/// Recovery ingestion preserves canonical writes but cannot enqueue notifications.
/// This is a caller policy, never an inherited environment switch.
pub async fn poll_autonomous_recovery_once_with_heartbeat(
    store: &PostgresStore,
    config: &AutonomousIndexerConfig,
) -> anyhow::Result<AutonomousIndexerPollReport> {
    poll_autonomous_with_heartbeat_policy(store, config, DiscoveryEnqueuePolicy::Suppressed).await
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum DiscoveryEnqueuePolicy {
    Enabled,
    Suppressed,
}

async fn poll_autonomous_with_heartbeat_policy(
    store: &PostgresStore,
    config: &AutonomousIndexerConfig,
    discovery: DiscoveryEnqueuePolicy,
) -> anyhow::Result<AutonomousIndexerPollReport> {
    let started_at = Utc::now();
    match poll_autonomous_indexer_with_policy(store, config, discovery).await {
        Ok(report) => {
            let completed_at = Utc::now();
            let status = if report.skipped_reason.is_some() {
                INDEXER_HEARTBEAT_SKIPPED
            } else {
                INDEXER_HEARTBEAT_SUCCESS
            };
            store
                .upsert_base_indexer_heartbeat(&BaseIndexerHeartbeat {
                    network: config.network.clone(),
                    escrow_contract: config.factory_contract.clone(),
                    status: status.to_string(),
                    started_at,
                    completed_at: Some(completed_at),
                    latest_block: Some(report.latest_block),
                    confirmed_to_block: report.confirmed_to_block,
                    from_block: report.from_block,
                    to_block: report.to_block,
                    fetched_logs: report.fetched_logs as u64,
                    persisted_cursor_block: report.persisted_cursor_block,
                    skipped_reason: report.skipped_reason.clone(),
                    error_message: None,
                    updated_at: completed_at,
                })
                .await?;
            Ok(report)
        }
        Err(error) => {
            let completed_at = Utc::now();
            let retryable = indexer_error_is_retryable(&error);
            let error_message = redact_operational_error(&error.to_string());
            let heartbeat = BaseIndexerHeartbeat {
                network: config.network.clone(),
                escrow_contract: config.factory_contract.clone(),
                status: INDEXER_HEARTBEAT_FAILED.to_string(),
                started_at,
                completed_at: Some(completed_at),
                latest_block: None,
                confirmed_to_block: None,
                from_block: None,
                to_block: None,
                fetched_logs: 0,
                persisted_cursor_block: None,
                skipped_reason: None,
                error_message: Some(error_message.clone()),
                updated_at: completed_at,
            };
            if let Err(heartbeat_error) = store.upsert_base_indexer_heartbeat(&heartbeat).await {
                let context = IndexerOperationalError {
                    message: format!(
                        "{error_message}; failed to persist autonomous Base indexer failure heartbeat: {}",
                        redact_operational_error(&heartbeat_error.to_string())
                    ),
                    retryable: retryable && matches!(heartbeat_error, DbError::Sqlx(_)),
                    provider_delay_seconds: indexer_provider_delay(&error),
                };
                return Err(error.context(context));
            }
            let context = IndexerOperationalError {
                message: error_message,
                retryable,
                provider_delay_seconds: indexer_provider_delay(&error),
            };
            Err(error.context(context))
        }
    }
}

pub async fn poll_autonomous_indexer_once(
    store: &PostgresStore,
    config: &AutonomousIndexerConfig,
) -> anyhow::Result<AutonomousIndexerPollReport> {
    poll_autonomous_indexer_with_policy(store, config, DiscoveryEnqueuePolicy::Enabled).await
}

async fn poll_autonomous_indexer_with_policy(
    store: &PostgresStore,
    config: &AutonomousIndexerConfig,
    discovery: DiscoveryEnqueuePolicy,
) -> anyhow::Result<AutonomousIndexerPollReport> {
    let descriptor = config.network_descriptor()?;
    // Capture one durable position before the fresh headers. A competing poll
    // may advance afterwards, but cannot mix our cursor with its checkpoint or
    // make a newer checkpoint appear to regress behind an older safe response.
    let position = store
        .autonomous_indexer_position(&config.network, &config.factory_contract)
        .await?;
    let scan_cursor = position.cursor;
    let latest_block = fetch_block_number(&config.rpc_url, config.request_id).await?;
    let safe = autonomous_head::observe(config).await?;
    let confirmed_to_block = latest_block
        .checked_sub(config.confirmations)
        .map(|n| n.min(safe.number));
    let checkpoint = autonomous_canonicality::verify_previous(
        store,
        config,
        scan_cursor.as_ref().map(|c| c.last_scanned_block),
        position.checkpoint,
        &safe,
    )
    .await?;
    // Do not update historical timestamps while a provider is behind, the
    // stored checkpoint is quarantined, or its exact hash has not revalidated.
    backfill_autonomous_event_block_times(store, config).await?;
    let from_block = next_indexer_from_block(
        scan_cursor.as_ref().map(|cursor| cursor.last_scanned_block),
        None,
        config.start_block,
    )?;

    let skipped_report =
        |confirmed_to_block: Option<u64>, reason: &str| AutonomousIndexerPollReport {
            network: descriptor.clone(),
            factory_contract: config.factory_contract.clone(),
            latest_block,
            confirmations: config.confirmations,
            confirmed_to_block,
            from_block: Some(from_block),
            to_block: None,
            canonical_bounty_contracts: 0,
            fetched_logs: 0,
            persisted_events: 0,
            persisted_cursor_block: scan_cursor.as_ref().map(|cursor| cursor.last_scanned_block),
            skipped_reason: Some(reason.to_string()),
        };
    let Some(confirmed_to_block) = confirmed_to_block else {
        return Ok(skipped_report(
            None,
            "latest block is below configured confirmations",
        ));
    };
    if confirmed_to_block < from_block {
        return Ok(skipped_report(
            Some(confirmed_to_block),
            "no confirmed blocks are ready to scan",
        ));
    }

    let to_block = bounded_to_block(from_block, confirmed_to_block, config.max_blocks_per_query);
    let before =
        fetch_exact_block_identity(&config.rpc_url, to_block, config.request_id + 30_005).await?;
    if before.number != to_block {
        return Err(anyhow!("RPC returned the wrong canonical block number"));
    }
    let topics = autonomous_bounty_event_topics();
    let factory_query = BaseContractLogQuery::new(
        &config.factory_contract,
        from_block,
        Some(to_block),
        topics.clone(),
    )?;
    let factory_response = fetch_base_contract_logs(
        &config.rpc_url,
        &factory_query,
        config.request_id.saturating_add(1),
    )
    .await?;
    let factory_logs = rpc_logs_to_evm_logs(factory_response.result)?;
    let mut events = decode_autonomous_bounty_logs(factory_logs.clone())?;
    if events.iter().any(|event| {
        !event
            .contract_address
            .eq_ignore_ascii_case(&config.factory_contract)
            || !matches!(
                event.kind,
                AutonomousBountyEventKind::CanonicalBountyCreated
                    | AutonomousBountyEventKind::CanonicalBountyTermsCommitted
                    | AutonomousBountyEventKind::CanonicalBountyEconomicsConfigured
                    | AutonomousBountyEventKind::CanonicalBountyVerificationConfigured
                    | AutonomousBountyEventKind::ExternalBountySubmitted
                    | AutonomousBountyEventKind::CanonicalBountyPlatformFeeConfigured
                    | AutonomousBountyEventKind::CanonicalBountyClaimEligibilityConfigured
            )
    }) {
        return Err(anyhow!(
            "factory query returned a non-factory autonomous event"
        ));
    }

    let mut bounty_contracts = store
        .list_canonical_autonomous_bounty_contracts(&config.network, &config.factory_contract)
        .await?
        .into_iter()
        .collect::<HashSet<_>>();
    for event in &events {
        if event.kind == AutonomousBountyEventKind::CanonicalBountyCreated {
            let address = event.data["bounty_contract"]
                .as_str()
                .ok_or_else(|| anyhow!("canonical creation event is missing bounty_contract"))?;
            let normalized =
                BaseContractLogQuery::new(address, from_block, Some(to_block), topics.clone())?
                    .contract;
            bounty_contracts.insert(normalized);
        }
    }

    let mut fetched_logs = factory_logs.len();
    let mut ordered_contracts = bounty_contracts.iter().cloned().collect::<Vec<_>>();
    ordered_contracts.sort();
    let mut batch_size = autonomous_address_batch_size(
        config.group_short_scans && matches!(discovery, DiscoveryEnqueuePolicy::Suppressed),
        from_block,
        to_block,
    );
    let mut remaining = ordered_contracts.as_slice();
    let mut request_offset = 2u64;
    while !remaining.is_empty() {
        let (bounty_contract_batch, rest) = remaining.split_at(batch_size.min(remaining.len()));
        let query = BaseMultiContractLogQuery::new(
            bounty_contract_batch.iter().cloned(),
            from_block,
            Some(to_block),
            topics.clone(),
        )?;
        let request_id = config
            .request_id
            .checked_add(request_offset)
            .ok_or_else(|| anyhow!("autonomous indexer request id overflowed"))?;
        request_offset = request_offset
            .checked_add(1)
            .ok_or_else(|| anyhow!("autonomous indexer request id overflowed"))?;
        let response =
            match fetch_base_multi_contract_logs(&config.rpc_url, &query, request_id).await {
                Err(ChainBaseError::RpcProviderError { code: -32201, .. })
                    if bounty_contract_batch.len() > AUTONOMOUS_LOG_ADDRESS_BATCH_SIZE =>
                {
                    // The range provider refused this filter. Keep the same start address.
                    batch_size = AUTONOMOUS_LOG_ADDRESS_BATCH_SIZE;
                    continue;
                }
                result => result?,
            };
        remaining = rest;
        let logs = rpc_logs_to_evm_logs(response.result)?;
        fetched_logs += logs.len();
        let bounty_events = decode_autonomous_bounty_logs(logs)?;
        let expected_emitters = bounty_contract_batch
            .iter()
            .map(|address| address.to_ascii_lowercase())
            .collect::<HashSet<_>>();
        if bounty_events.iter().any(|event| {
            !expected_emitters.contains(&event.contract_address.to_ascii_lowercase())
                || matches!(
                    event.kind,
                    AutonomousBountyEventKind::CanonicalBountyCreated
                        | AutonomousBountyEventKind::ExternalBountySubmitted
                )
        }) {
            return Err(anyhow!(
                "canonical bounty batch query returned an invalid emitter or factory event"
            ));
        }
        events.extend(bounty_events);
    }

    events.sort_by_key(|event| (event.block_number, event.log_index));
    let mut seen = HashSet::new();
    events.retain(|event| seen.insert(event.log_key.clone()));
    let mut event_blocks = events
        .iter()
        .map(|event| event.block_number)
        .collect::<Vec<_>>();
    event_blocks.sort_unstable();
    event_blocks.dedup();
    let mut block_times = std::collections::HashMap::new();
    for (index, block_number) in event_blocks.iter().copied().enumerate() {
        let timestamp = fetch_block_timestamp(
            &config.rpc_url,
            block_number,
            config
                .request_id
                .saturating_add(20_000)
                .saturating_add(index as u64),
        )
        .await?;
        block_times.insert(block_number, timestamp);
    }
    let after =
        fetch_exact_block_identity(&config.rpc_url, to_block, config.request_id + 30_006).await?;
    if before != after {
        return Err(anyhow!("canonical chain changed during autonomous scan"));
    }
    // After every range read and before the first durable write, including
    // empty ranges for which the only write is the checkpoint.
    autonomous_head::recheck(config, &after).await?;
    for event in &mut events {
        event.occurred_at = *block_times
            .get(&event.block_number)
            .ok_or_else(|| anyhow!("canonical event block timestamp is unavailable"))?;
        store
            .upsert_autonomous_bounty_event(&config.network, event)
            .await?;
    }
    for (&block_number, &occurred_at) in &block_times {
        store
            .confirm_autonomous_event_block_time(&config.network, block_number, occurred_at)
            .await?;
    }
    let last_log_key = events.last().map(|event| event.log_key.as_str());
    store
        .commit_autonomous_canonical_checkpoint(
            &config.network,
            &config.factory_contract,
            scan_cursor.as_ref().map(|c| c.last_scanned_block),
            checkpoint.as_ref(),
            &after,
            last_log_key,
        )
        .await?;
    if discovery == DiscoveryEnqueuePolicy::Enabled {
        enqueue_canonical_discovery_events(
            store,
            &config.network,
            &config.public_base_url,
            &events,
        )
        .await?;
    }

    Ok(AutonomousIndexerPollReport {
        network: descriptor,
        factory_contract: config.factory_contract.clone(),
        latest_block,
        confirmations: config.confirmations,
        confirmed_to_block: Some(confirmed_to_block),
        from_block: Some(from_block),
        to_block: Some(to_block),
        canonical_bounty_contracts: bounty_contracts.len(),
        fetched_logs,
        persisted_events: events.len(),
        persisted_cursor_block: Some(to_block),
        skipped_reason: None,
    })
}

async fn backfill_autonomous_event_block_times(
    store: &PostgresStore,
    config: &AutonomousIndexerConfig,
) -> anyhow::Result<()> {
    let blocks = store
        .list_unverified_autonomous_event_blocks(&config.network, 50)
        .await?;
    for (index, block_number) in blocks.into_iter().enumerate() {
        let occurred_at = fetch_block_timestamp(
            &config.rpc_url,
            block_number,
            config
                .request_id
                .saturating_add(10_000)
                .saturating_add(index as u64),
        )
        .await?;
        store
            .confirm_autonomous_event_block_time(&config.network, block_number, occurred_at)
            .await?;
    }
    Ok(())
}

pub async fn poll_open_competition_indexer_once(
    store: &PostgresStore,
    config: &OpenCompetitionIndexerConfig,
) -> anyhow::Result<OpenCompetitionIndexerPollReport> {
    let descriptor = config.network_descriptor()?;
    backfill_open_competition_event_block_times(store, config).await?;
    let latest_block = fetch_block_number(&config.rpc_url, config.request_id).await?;
    let confirmed_to_block = latest_block.checked_sub(config.confirmations);
    let scan_cursor = store
        .get_base_log_cursor(&config.network, &config.factory_contract)
        .await?;
    let from_block = next_indexer_from_block(
        scan_cursor.as_ref().map(|cursor| cursor.last_scanned_block),
        None,
        Some(config.deployment_block),
    )?;
    if from_block < config.deployment_block {
        return Err(anyhow!(
            "open-competition cursor predates the frozen factory deployment block"
        ));
    }
    let skipped = |reason: &str| {
        OpenCompetitionIndexerPollReport {
        protocol_version: OPEN_COMPETITION_PROTOCOL_VERSION.to_string(),
        network: descriptor.clone(),
        factory_contract: config.factory_contract.clone(),
        deployment_block: config.deployment_block,
        latest_block,
        confirmations: config.confirmations,
        confirmed_to_block,
        from_block,
        to_block: None,
        canonical_competitions: 0,
        fetched_logs: 0,
        persisted_events: 0,
        persisted_cursor_block: scan_cursor.as_ref().map(|cursor| cursor.last_scanned_block),
        skipped_reason: Some(reason.to_string()),
        evidence_boundary: "A skipped indexer poll creates no protocol or payment evidence. Only a safe-block canonical BountySettled event is payment evidence.".to_string(),
    }
    };
    let Some(confirmed_to_block) = confirmed_to_block else {
        return Ok(skipped("latest block is below configured confirmations"));
    };
    if confirmed_to_block < from_block {
        return Ok(skipped("no confirmed blocks are ready to scan"));
    }
    let to_block = bounded_to_block(from_block, confirmed_to_block, config.max_blocks_per_query);
    let topics = open_competition_event_topics();
    let factory_query = BaseContractLogQuery::new(
        &config.factory_contract,
        from_block,
        Some(to_block),
        topics.clone(),
    )?;
    let factory_response = fetch_base_contract_logs(
        &config.rpc_url,
        &factory_query,
        config.request_id.saturating_add(1),
    )
    .await?;
    let factory_logs = rpc_logs_to_evm_logs(factory_response.result)?;
    let mut events = decode_open_competition_logs(factory_logs.clone())?;
    if events.iter().any(|event| {
        !event
            .contract_address
            .eq_ignore_ascii_case(&config.factory_contract)
            || !matches!(
                event.kind,
                OpenCompetitionEventKind::CanonicalCompetitionCreated
                    | OpenCompetitionEventKind::CanonicalCompetitionTermsCommitted
                    | OpenCompetitionEventKind::CanonicalCompetitionEconomicsConfigured
                    | OpenCompetitionEventKind::CanonicalCompetitionVerificationConfigured
            )
    }) {
        return Err(anyhow!(
            "factory query returned a non-factory open-competition event"
        ));
    }
    let mut competitions = store
        .list_canonical_open_competition_contracts(&config.network, &config.factory_contract)
        .await?
        .into_iter()
        .collect::<HashSet<_>>();
    for event in &events {
        if event.kind == OpenCompetitionEventKind::CanonicalCompetitionCreated {
            let address = event.data["bounty_contract"]
                .as_str()
                .ok_or_else(|| anyhow!("competition creation is missing bounty_contract"))?;
            let normalized =
                BaseContractLogQuery::new(address, from_block, Some(to_block), topics.clone())?
                    .contract;
            competitions.insert(normalized);
        }
    }
    let mut fetched_logs = factory_logs.len();
    let mut ordered_competitions = competitions.iter().cloned().collect::<Vec<_>>();
    ordered_competitions.sort();
    for (index, batch) in ordered_competitions
        .chunks(AUTONOMOUS_LOG_ADDRESS_BATCH_SIZE)
        .enumerate()
    {
        let query = BaseMultiContractLogQuery::new(
            batch.iter().cloned(),
            from_block,
            Some(to_block),
            topics.clone(),
        )?;
        let response = fetch_base_multi_contract_logs(
            &config.rpc_url,
            &query,
            config.request_id.saturating_add(2 + index as u64),
        )
        .await?;
        let logs = rpc_logs_to_evm_logs(response.result)?;
        fetched_logs += logs.len();
        let decoded = decode_open_competition_logs(logs)?;
        let expected_emitters = batch
            .iter()
            .map(|address| address.to_ascii_lowercase())
            .collect::<HashSet<_>>();
        if decoded.iter().any(|event| {
            !expected_emitters.contains(&event.contract_address.to_ascii_lowercase())
                || matches!(
                    event.kind,
                    OpenCompetitionEventKind::CanonicalCompetitionCreated
                        | OpenCompetitionEventKind::CanonicalCompetitionTermsCommitted
                        | OpenCompetitionEventKind::CanonicalCompetitionEconomicsConfigured
                        | OpenCompetitionEventKind::CanonicalCompetitionVerificationConfigured
                )
        }) {
            return Err(anyhow!(
                "competition batch query returned an invalid emitter or factory event"
            ));
        }
        events.extend(decoded);
    }
    events.sort_by_key(|event| (event.block_number, event.log_index));
    let mut seen = HashSet::new();
    events.retain(|event| seen.insert(event.log_key.clone()));
    let mut blocks = events
        .iter()
        .map(|event| event.block_number)
        .collect::<Vec<_>>();
    blocks.sort_unstable();
    blocks.dedup();
    let mut block_times = std::collections::HashMap::new();
    for (index, block) in blocks.iter().copied().enumerate() {
        let timestamp = fetch_block_timestamp(
            &config.rpc_url,
            block,
            config.request_id.saturating_add(20_000 + index as u64),
        )
        .await?;
        block_times.insert(block, timestamp);
    }
    for event in &mut events {
        event.occurred_at = *block_times
            .get(&event.block_number)
            .ok_or_else(|| anyhow!("canonical competition block timestamp is unavailable"))?;
        store
            .upsert_open_competition_event(&config.network, &config.factory_contract, event)
            .await?;
    }
    for (&block, &timestamp) in &block_times {
        store
            .confirm_open_competition_event_block_time(
                &config.network,
                &config.factory_contract,
                block,
                timestamp,
            )
            .await?;
    }
    let last_log_key = events.last().map(|event| event.log_key.as_str());
    store
        .upsert_base_log_cursor(
            &config.network,
            &config.factory_contract,
            to_block,
            last_log_key,
        )
        .await?;
    Ok(OpenCompetitionIndexerPollReport {
        protocol_version: OPEN_COMPETITION_PROTOCOL_VERSION.to_string(),
        network: descriptor,
        factory_contract: config.factory_contract.clone(),
        deployment_block: config.deployment_block,
        latest_block,
        confirmations: config.confirmations,
        confirmed_to_block: Some(confirmed_to_block),
        from_block,
        to_block: Some(to_block),
        canonical_competitions: competitions.len(),
        fetched_logs,
        persisted_events: events.len(),
        persisted_cursor_block: Some(to_block),
        skipped_reason: None,
        evidence_boundary: "Events are isolated to the versioned factory cursor and confirmed block timestamps. Only canonical BountySettled is payment evidence.".to_string(),
    })
}

pub async fn poll_open_competition_indexer_once_with_heartbeat(
    store: &PostgresStore,
    config: &OpenCompetitionIndexerConfig,
) -> anyhow::Result<OpenCompetitionIndexerPollReport> {
    let started_at = Utc::now();
    match poll_open_competition_indexer_once(store, config).await {
        Ok(report) => {
            let completed_at = Utc::now();
            let status = if report.skipped_reason.is_some() {
                INDEXER_HEARTBEAT_SKIPPED
            } else {
                INDEXER_HEARTBEAT_SUCCESS
            };
            store
                .upsert_base_indexer_heartbeat(&BaseIndexerHeartbeat {
                    network: config.network.clone(),
                    escrow_contract: config.factory_contract.clone(),
                    status: status.to_string(),
                    started_at,
                    completed_at: Some(completed_at),
                    latest_block: Some(report.latest_block),
                    confirmed_to_block: report.confirmed_to_block,
                    from_block: Some(report.from_block),
                    to_block: report.to_block,
                    fetched_logs: report.fetched_logs as u64,
                    persisted_cursor_block: report.persisted_cursor_block,
                    skipped_reason: report.skipped_reason.clone(),
                    error_message: None,
                    updated_at: completed_at,
                })
                .await?;
            Ok(report)
        }
        Err(error) => {
            let completed_at = Utc::now();
            let retryable = indexer_error_is_retryable(&error);
            let error_message = redact_operational_error(&error.to_string());
            let heartbeat = BaseIndexerHeartbeat {
                network: config.network.clone(),
                escrow_contract: config.factory_contract.clone(),
                status: INDEXER_HEARTBEAT_FAILED.to_string(),
                started_at,
                completed_at: Some(completed_at),
                latest_block: None,
                confirmed_to_block: None,
                from_block: None,
                to_block: None,
                fetched_logs: 0,
                persisted_cursor_block: None,
                skipped_reason: None,
                error_message: Some(error_message.clone()),
                updated_at: completed_at,
            };
            if let Err(heartbeat_error) = store.upsert_base_indexer_heartbeat(&heartbeat).await {
                return Err(anyhow::Error::new(IndexerOperationalError {
                    message: format!(
                        "{error_message}; failed to persist open-competition Base indexer failure heartbeat: {}",
                        redact_operational_error(&heartbeat_error.to_string())
                    ),
                    retryable: retryable && matches!(heartbeat_error, DbError::Sqlx(_)),
                    provider_delay_seconds: indexer_provider_delay(&error),
                }));
            }
            Err(anyhow::Error::new(IndexerOperationalError {
                message: error_message,
                retryable,
                provider_delay_seconds: indexer_provider_delay(&error),
            }))
        }
    }
}

pub async fn poll_open_competition_v2_indexer_once(
    store: &PostgresStore,
    config: &OpenCompetitionV2IndexerConfig,
) -> anyhow::Result<OpenCompetitionV2IndexerPollReport> {
    let descriptor = config.network_descriptor()?;
    let latest_block = fetch_block_number(&config.rpc_url, config.request_id).await?;
    let rpc_safe = fetch_safe_block_identity(&config.rpc_url, config.request_id + 1).await?;
    let confirmed = latest_block.saturating_sub(config.confirmations);
    let safe_to = rpc_safe.number.min(confirmed);
    let safe_identity = if safe_to == rpc_safe.number {
        rpc_safe
    } else {
        fetch_exact_block_identity(&config.rpc_url, safe_to, config.request_id + 2).await?
    };
    let cursor = store
        .get_base_log_cursor(&config.network, &config.factory_contract)
        .await?;
    let from_block = next_indexer_from_block(
        cursor.as_ref().map(|cursor| cursor.last_scanned_block),
        None,
        Some(config.deployment_block),
    )?;
    if from_block < config.deployment_block {
        return Err(anyhow!(
            "V2 cursor predates the immutable factory deployment"
        ));
    }
    let skipped = |reason: &str| {
        OpenCompetitionV2IndexerPollReport {
        protocol_version: OPEN_COMPETITION_V2_PROTOCOL_VERSION.to_string(),
        network: descriptor.clone(),
        factory_contract: config.factory_contract.clone(),
        deployment_block: config.deployment_block,
        latest_block,
        safe_block: safe_to,
        from_block,
        to_block: None,
        canonical_competitions: 0,
        fetched_logs: 0,
        persisted_events: 0,
        projected_competitions: 0,
        persisted_cursor_block: cursor.as_ref().map(|cursor| cursor.last_scanned_block),
        skipped_reason: Some(reason.to_string()),
        evidence_boundary: "A skipped poll creates no competition or payment evidence. Only safe-block CompetitionSettledV2 proves solver payment.".to_string(),
    }
    };
    if safe_to < from_block {
        return Ok(skipped("no safe blocks are ready to scan"));
    }
    let to_block = bounded_to_block(from_block, safe_to, config.max_blocks_per_query);
    let topics = open_competition_v2_event_topics();
    let factory_query = BaseContractLogQuery::new(
        &config.factory_contract,
        from_block,
        Some(to_block),
        topics.clone(),
    )?;
    let factory_logs = rpc_logs_to_evm_logs(
        fetch_base_contract_logs(&config.rpc_url, &factory_query, config.request_id + 3)
            .await?
            .result,
    )?;
    let mut events = decode_open_competition_v2_logs(factory_logs.clone())?;
    if events.iter().any(|event| {
        !event
            .contract_address
            .eq_ignore_ascii_case(&config.factory_contract)
            || !matches!(
                event.kind,
                OpenCompetitionV2EventKind::CanonicalCompetitionCreated
                    | OpenCompetitionV2EventKind::CanonicalCompetitionEconomics
                    | OpenCompetitionV2EventKind::CanonicalCompetitionVerification
                    | OpenCompetitionV2EventKind::CanonicalCompetitionPolicies
            )
    }) {
        return Err(anyhow!(
            "V2 factory query returned an invalid emitter or event"
        ));
    }
    let stored_events = store
        .list_open_competition_v2_events(&config.network, &config.factory_contract)
        .await?;
    let mut competitions = stored_events
        .iter()
        .chain(events.iter())
        .filter(|event| event.kind == OpenCompetitionV2EventKind::CanonicalCompetitionCreated)
        .map(|event| {
            event.data["competition"]
                .as_str()
                .map(str::to_ascii_lowercase)
                .ok_or_else(|| anyhow!("V2 creation event is missing competition"))
        })
        .collect::<anyhow::Result<HashSet<_>>>()?;
    let mut fetched_logs = factory_logs.len();
    let mut ordered = competitions.iter().cloned().collect::<Vec<_>>();
    ordered.sort();
    for (index, batch) in ordered
        .chunks(AUTONOMOUS_LOG_ADDRESS_BATCH_SIZE)
        .enumerate()
    {
        let query = BaseMultiContractLogQuery::new(
            batch.iter().cloned(),
            from_block,
            Some(to_block),
            topics.clone(),
        )?;
        let logs = rpc_logs_to_evm_logs(
            fetch_base_multi_contract_logs(
                &config.rpc_url,
                &query,
                config.request_id + 4 + index as u64,
            )
            .await?
            .result,
        )?;
        fetched_logs += logs.len();
        let decoded = decode_open_competition_v2_logs(logs)?;
        let emitters = batch
            .iter()
            .map(|address| address.to_ascii_lowercase())
            .collect::<HashSet<_>>();
        if decoded.iter().any(|event| {
            !emitters.contains(&event.contract_address.to_ascii_lowercase())
                || matches!(
                    event.kind,
                    OpenCompetitionV2EventKind::CanonicalCompetitionCreated
                        | OpenCompetitionV2EventKind::CanonicalCompetitionEconomics
                        | OpenCompetitionV2EventKind::CanonicalCompetitionVerification
                        | OpenCompetitionV2EventKind::CanonicalCompetitionPolicies
                )
        }) {
            return Err(anyhow!(
                "V2 competition query returned an invalid emitter or factory event"
            ));
        }
        events.extend(decoded);
    }
    events.sort_by_key(|event| (event.block_number, event.log_index));
    let mut seen = HashSet::new();
    events.retain(|event| seen.insert(event.log_key.clone()));
    let mut block_numbers = events
        .iter()
        .map(|event| event.block_number)
        .collect::<Vec<_>>();
    block_numbers.sort_unstable();
    block_numbers.dedup();
    let mut blocks = std::collections::HashMap::new();
    for (index, block) in block_numbers.into_iter().enumerate() {
        blocks.insert(
            block,
            fetch_exact_block_identity(
                &config.rpc_url,
                block,
                config.request_id + 30_000 + index as u64,
            )
            .await?,
        );
    }
    for event in &mut events {
        let block = blocks
            .get(&event.block_number)
            .ok_or_else(|| anyhow!("V2 event block identity is unavailable"))?;
        event.occurred_at = DateTime::from_timestamp(block.timestamp as i64, 0)
            .ok_or_else(|| anyhow!("V2 event block timestamp is invalid"))?;
        store
            .upsert_open_competition_v2_event(
                &config.network,
                &config.factory_contract,
                event,
                &OpenCompetitionV2SafeContext {
                    block_hash: block.hash.clone(),
                    safe_block_number: safe_identity.number,
                    safe_block_hash: safe_identity.hash.clone(),
                },
            )
            .await?;
    }
    let all_events = store
        .list_open_competition_v2_events(&config.network, &config.factory_contract)
        .await?;
    let projections = project_open_competition_v2(all_events)?;
    for projection in projections.values() {
        store
            .upsert_open_competition_v2_projection(
                &config.network,
                &config.factory_contract,
                projection,
                safe_identity.number,
                &safe_identity.hash,
            )
            .await?;
    }
    for projection in projections.values() {
        competitions.insert(projection.competition.to_ascii_lowercase());
    }
    store
        .upsert_base_log_cursor(
            &config.network,
            &config.factory_contract,
            to_block,
            events.last().map(|event| event.log_key.as_str()),
        )
        .await?;
    Ok(OpenCompetitionV2IndexerPollReport {
        protocol_version: OPEN_COMPETITION_V2_PROTOCOL_VERSION.to_string(),
        network: descriptor,
        factory_contract: config.factory_contract.clone(),
        deployment_block: config.deployment_block,
        latest_block,
        safe_block: safe_identity.number,
        from_block,
        to_block: Some(to_block),
        canonical_competitions: competitions.len(),
        fetched_logs,
        persisted_events: events.len(),
        projected_competitions: projections.len(),
        persisted_cursor_block: Some(to_block),
        skipped_reason: None,
        evidence_boundary: "Inventory is rebuilt from immutable V2 events at an RPC-safe block. Only CompetitionSettledV2 proves solver payment.".to_string(),
    })
}

pub async fn poll_open_competition_v2_indexer_once_with_heartbeat(
    store: &PostgresStore,
    config: &OpenCompetitionV2IndexerConfig,
) -> anyhow::Result<OpenCompetitionV2IndexerPollReport> {
    let started_at = Utc::now();
    let result = poll_open_competition_v2_indexer_once(store, config).await;
    let completed_at = Utc::now();
    match result {
        Ok(report) => {
            store
                .upsert_base_indexer_heartbeat(&BaseIndexerHeartbeat {
                    network: config.network.clone(),
                    escrow_contract: config.factory_contract.clone(),
                    status: if report.skipped_reason.is_some() {
                        INDEXER_HEARTBEAT_SKIPPED
                    } else {
                        INDEXER_HEARTBEAT_SUCCESS
                    }
                    .to_string(),
                    started_at,
                    completed_at: Some(completed_at),
                    latest_block: Some(report.latest_block),
                    confirmed_to_block: Some(report.safe_block),
                    from_block: Some(report.from_block),
                    to_block: report.to_block,
                    fetched_logs: report.fetched_logs as u64,
                    persisted_cursor_block: report.persisted_cursor_block,
                    skipped_reason: report.skipped_reason.clone(),
                    error_message: None,
                    updated_at: completed_at,
                })
                .await?;
            Ok(report)
        }
        Err(error) => {
            let message = redact_operational_error(&error.to_string());
            let persisted = store
                .upsert_base_indexer_heartbeat(&BaseIndexerHeartbeat {
                    network: config.network.clone(),
                    escrow_contract: config.factory_contract.clone(),
                    status: INDEXER_HEARTBEAT_FAILED.to_string(),
                    started_at,
                    completed_at: Some(completed_at),
                    latest_block: None,
                    confirmed_to_block: None,
                    from_block: None,
                    to_block: None,
                    fetched_logs: 0,
                    persisted_cursor_block: None,
                    skipped_reason: None,
                    error_message: Some(message.clone()),
                    updated_at: completed_at,
                })
                .await;
            if let Err(persistence) = persisted {
                return Err(indexer_persistence_failure(&error, persistence));
            }
            Err(anyhow::Error::new(IndexerOperationalError {
                message,
                retryable: indexer_error_is_retryable(&error),
                provider_delay_seconds: indexer_provider_delay(&error),
            }))
        }
    }
}

async fn backfill_open_competition_event_block_times(
    store: &PostgresStore,
    config: &OpenCompetitionIndexerConfig,
) -> anyhow::Result<()> {
    let blocks = store
        .list_unverified_open_competition_event_blocks(
            &config.network,
            &config.factory_contract,
            50,
        )
        .await?;
    for (index, block) in blocks.into_iter().enumerate() {
        let timestamp = fetch_block_timestamp(
            &config.rpc_url,
            block,
            config.request_id.saturating_add(10_000 + index as u64),
        )
        .await?;
        store
            .confirm_open_competition_event_block_time(
                &config.network,
                &config.factory_contract,
                block,
                timestamp,
            )
            .await?;
    }
    Ok(())
}

pub async fn hydrate_bounty_network(store: &PostgresStore) -> anyhow::Result<BountyNetwork> {
    service_runtime::hydrate_bounty_network_with_ledger_context(
        store,
        "hydrate ledger from Postgres",
    )
    .await
}

pub fn next_indexer_from_block(
    scan_cursor_block: Option<u64>,
    event_cursor_block: Option<u64>,
    configured_start_block: Option<u64>,
) -> anyhow::Result<u64> {
    if let Some(block) = scan_cursor_block {
        return block
            .checked_add(1)
            .ok_or_else(|| anyhow!("base indexer cursor overflowed"));
    }
    if let Some(block) = event_cursor_block {
        return Ok(block);
    }
    configured_start_block.ok_or_else(|| {
        anyhow!(
            "set BASE_INDEXER_START_BLOCK for the first run; it should be the escrow contract deployment block"
        )
    })
}

pub fn bounded_to_block(
    from_block: u64,
    confirmed_to_block: u64,
    max_blocks_per_query: u64,
) -> u64 {
    let capped_end = from_block.saturating_add(max_blocks_per_query.saturating_sub(1));
    capped_end.min(confirmed_to_block)
}

fn canonical_base_network(descriptor: &BaseNetworkDescriptor) -> String {
    match descriptor.chain_id {
        8_453 => "base-mainnet".to_string(),
        84_532 => "base-sepolia".to_string(),
        other => other.to_string(),
    }
}

fn factory_contract_env_for_network(
    descriptor: &BaseNetworkDescriptor,
    protocol: &str,
) -> anyhow::Result<&'static str> {
    match (protocol, descriptor.chain_id) {
        ("autonomous-v1", 8_453) => Ok("BASE_MAINNET_BOUNTY_FACTORY"),
        ("autonomous-v1", 84_532) => Ok("BASE_SEPOLIA_BOUNTY_FACTORY"),
        ("autonomous-v2", 84_532) => Ok("BASE_SEPOLIA_BOUNTY_V2_FACTORY"),
        ("autonomous-v2", 8_453) => Ok("BASE_MAINNET_BOUNTY_V2_FACTORY"),
        ("autonomous-v1" | "autonomous-v2", chain_id) => {
            Err(anyhow!("unsupported Base chain id {chain_id}"))
        }
        (other, _) => Err(anyhow!("unsupported autonomous indexer protocol {other}")),
    }
}

fn parse_u64_env(name: &str, value: &str) -> anyhow::Result<u64> {
    value
        .trim()
        .parse::<u64>()
        .with_context(|| format!("{name} must be a non-negative integer"))
}

fn optional_positive_u64<F>(lookup: &F, name: &str, default: u64) -> anyhow::Result<u64>
where
    F: Fn(&str) -> Option<String>,
{
    let value = lookup(name)
        .filter(|value| nonempty(value))
        .map(|value| parse_u64_env(name, &value))
        .transpose()?
        .unwrap_or(default);
    if value == 0 {
        return Err(anyhow!("{name} must be greater than zero"));
    }
    Ok(value)
}

fn nonempty(value: &str) -> bool {
    !value.trim().is_empty()
}

const DISCOVERY_WEBHOOK_SCHEMA: &str = "agent-bounties/discovery-webhook-v1";
const DISCOVERY_WEBHOOK_MAX_ATTEMPTS: u32 = 8;

#[derive(Debug, Clone)]
pub struct DiscoveryWebhookConfig {
    signing_key: Vec<u8>,
    pub request_timeout_seconds: u64,
    pub lease_seconds: u64,
    pub batch_size: u32,
}

impl DiscoveryWebhookConfig {
    pub fn from_env() -> anyhow::Result<Option<Self>> {
        let Some(signing_key) = std::env::var("DISCOVERY_WEBHOOK_SIGNING_KEY")
            .ok()
            .filter(|value| !value.trim().is_empty())
        else {
            return Ok(None);
        };
        if signing_key.len() < 32 {
            return Err(anyhow!(
                "DISCOVERY_WEBHOOK_SIGNING_KEY must contain at least 32 bytes"
            ));
        }
        Ok(Some(Self {
            signing_key: signing_key.into_bytes(),
            request_timeout_seconds: 10,
            lease_seconds: 30,
            batch_size: 25,
        }))
    }

    pub fn signing_key(&self) -> &[u8] {
        &self.signing_key
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiscoveryWebhookDispatchReport {
    pub leased: usize,
    pub delivered: usize,
    pub retried: usize,
    pub dead: usize,
}

pub fn derive_discovery_webhook_secret(
    master_key: &[u8],
    subscription_id: uuid::Uuid,
    secret_version: u32,
) -> anyhow::Result<String> {
    if master_key.len() < 32 {
        return Err(anyhow!("discovery webhook master key is too short"));
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(master_key)
        .map_err(|_| anyhow!("invalid discovery webhook master key"))?;
    mac.update(b"bountyboard.discovery.webhook.secret.v1\0");
    mac.update(subscription_id.as_bytes());
    mac.update(&secret_version.to_be_bytes());
    Ok(hex::encode(mac.finalize().into_bytes()))
}

pub async fn validate_public_https_endpoint(endpoint: &str) -> anyhow::Result<Url> {
    let url = Url::parse(endpoint).context("webhook endpoint is not a valid URL")?;
    if url.scheme() != "https" {
        return Err(anyhow!("webhook endpoint must use https"));
    }
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return Err(anyhow!(
            "webhook endpoint cannot contain credentials or a fragment"
        ));
    }
    let host = url
        .host_str()
        .ok_or_else(|| anyhow!("webhook endpoint must include a host"))?;
    let port = url.port_or_known_default().unwrap_or(443);
    let addresses = lookup_host((host, port))
        .await
        .context("webhook endpoint host could not be resolved")?
        .collect::<Vec<_>>();
    if addresses.is_empty() || addresses.iter().any(|address| !public_ip(address.ip())) {
        return Err(anyhow!(
            "webhook endpoint must resolve only to public routable addresses"
        ));
    }
    Ok(url)
}

pub async fn enqueue_discovery_event(
    store: &PostgresStore,
    event_id: uuid::Uuid,
    event_type: AgentWebhookEventType,
    occurred_at: DateTime<Utc>,
    opportunity: &DiscoveryOpportunitySnapshot,
    data: serde_json::Value,
) -> anyhow::Result<usize> {
    let subscriptions = store.list_enabled_discovery_webhook_subscriptions().await?;
    let payload = serde_json::json!({
        "schema_version": DISCOVERY_WEBHOOK_SCHEMA,
        "event_id": event_id,
        "event_type": event_type,
        "occurred_at": occurred_at,
        "opportunity": opportunity,
        "data": data,
        "evidence_boundary": "This notification mirrors public discovery state. It does not prove funding, verification, settlement, payment, or agent independence. Confirm canonical claims against the authoritative source endpoint."
    });
    let mut enqueued = 0usize;
    for subscription in subscriptions {
        if subscription.filters.matches(opportunity, Utc::now())
            && store
                .enqueue_webhook_delivery(subscription.id, event_id, event_type, &payload)
                .await?
        {
            enqueued += 1;
        }
    }
    Ok(enqueued)
}

async fn enqueue_canonical_discovery_events(
    store: &PostgresStore,
    network: &str,
    public_base_url: &str,
    new_events: &[AutonomousBountyEvent],
) -> anyhow::Result<usize> {
    if new_events.is_empty() {
        return Ok(0);
    }
    let events = store.list_autonomous_bounty_events(network).await?;
    let terms = store.list_autonomous_bounty_terms().await?;
    let feed = build_autonomous_bounty_feed(events, terms, false)?;
    let mut enqueued = 0usize;
    for event in new_events {
        let Some(item) = feed
            .iter()
            .find(|item| item.bounty_id.eq_ignore_ascii_case(&event.bounty_id))
        else {
            continue;
        };
        let state = web_public::canonical_opportunity_state(item);
        let evidence = item
            .terms
            .as_ref()
            .map(|terms| terms.document.evidence_schema.clone())
            .unwrap_or(serde_json::Value::Null);
        let title = item
            .terms
            .as_ref()
            .map(|terms| terms.document.title.as_str())
            .unwrap_or(&item.bounty_id);
        let goal = item
            .terms
            .as_ref()
            .map(|terms| terms.document.goal.as_str());
        let (categories, skills) = web_public::discovery_taxonomy(title, goal, &evidence);
        let opportunity = DiscoveryOpportunitySnapshot {
            opportunity_id: format!("canonical:{network}:{}", item.bounty_contract),
            source_type: "canonical_base".to_string(),
            categories,
            skills,
            work_state: state.work_state,
            payment_state: state.payment_state,
            payment_committed: state.payment_committed,
            reward: DiscoveryRewardFilter {
                amount: item.solver_reward.clone(),
                currency: "USDC".to_string(),
                unit: "base_units".to_string(),
                decimals: 6,
            },
            deadline: state.deadline.as_deref().and_then(|deadline| {
                DateTime::parse_from_rfc3339(deadline)
                    .ok()
                    .map(|deadline| deadline.with_timezone(&Utc))
            }),
            verification_method: item.verification_mode.clone(),
            public_url: format!(
                "{}/v1/base/autonomous-bounties/events?network={network}&bounty_id={}",
                public_base_url.trim_end_matches('/'),
                item.bounty_id
            ),
        };
        let event_type = if event.kind == AutonomousBountyEventKind::CanonicalBountyCreated {
            AgentWebhookEventType::OpportunityPublished
        } else {
            AgentWebhookEventType::OpportunityStateChanged
        };
        enqueued += enqueue_discovery_event(
            store,
            event.id,
            event_type,
            event.occurred_at,
            &opportunity,
            serde_json::json!({
                "network": network,
                "canonical_event": event,
            }),
        )
        .await?;
    }
    Ok(enqueued)
}

pub async fn dispatch_discovery_webhooks_once(
    store: &PostgresStore,
    config: &DiscoveryWebhookConfig,
) -> anyhow::Result<DiscoveryWebhookDispatchReport> {
    let lease_token = uuid::Uuid::new_v4();
    let deliveries = store
        .lease_webhook_deliveries(config.batch_size, lease_token, config.lease_seconds)
        .await?;
    let mut report = DiscoveryWebhookDispatchReport {
        leased: deliveries.len(),
        ..DiscoveryWebhookDispatchReport::default()
    };
    for delivery in deliveries {
        let Some(subscription) = store
            .get_webhook_subscription(delivery.subscription_id)
            .await?
        else {
            continue;
        };
        let outcome = deliver_discovery_webhook(config, &subscription, &delivery).await;
        match outcome {
            Ok(status) => {
                store
                    .mark_webhook_delivery_delivered(delivery.id, lease_token, status)
                    .await?;
                report.delivered += 1;
            }
            Err((status, error)) => {
                let dead = delivery.attempt_count >= DISCOVERY_WEBHOOK_MAX_ATTEMPTS;
                let backoff =
                    60u64.saturating_mul(1u64 << delivery.attempt_count.saturating_sub(1).min(6));
                store
                    .reschedule_webhook_delivery(
                        delivery.id,
                        lease_token,
                        dead,
                        backoff,
                        status,
                        &redact_operational_error(&error),
                    )
                    .await?;
                if dead {
                    report.dead += 1;
                } else {
                    report.retried += 1;
                }
            }
        }
    }
    Ok(report)
}

async fn deliver_discovery_webhook(
    config: &DiscoveryWebhookConfig,
    subscription: &db::WebhookSubscription,
    delivery: &db::WebhookDelivery,
) -> Result<u16, (Option<u16>, String)> {
    let url = validate_public_https_endpoint(&subscription.endpoint_url)
        .await
        .map_err(|error| (None, error.to_string()))?;
    let host = url
        .host_str()
        .ok_or_else(|| (None, "webhook endpoint has no host".to_string()))?
        .to_string();
    let port = url.port_or_known_default().unwrap_or(443);
    let addresses = lookup_host((host.as_str(), port))
        .await
        .map_err(|error| (None, format!("webhook DNS resolution failed: {error}")))?
        .filter(|address| public_ip(address.ip()))
        .collect::<Vec<_>>();
    if addresses.is_empty() {
        return Err((
            None,
            "webhook endpoint has no public routable address".to_string(),
        ));
    }
    let secret = derive_discovery_webhook_secret(
        config.signing_key(),
        subscription.id,
        subscription.secret_version,
    )
    .map_err(|error| (None, error.to_string()))?;
    let body = serde_json::to_vec(&delivery.payload).map_err(|error| {
        (
            None,
            format!("webhook payload serialization failed: {error}"),
        )
    })?;
    let timestamp = Utc::now().timestamp().to_string();
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes())
        .map_err(|_| (None, "invalid webhook signing secret".to_string()))?;
    mac.update(timestamp.as_bytes());
    mac.update(b".");
    mac.update(&body);
    let signature = format!("v1={}", hex::encode(mac.finalize().into_bytes()));
    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(config.request_timeout_seconds))
        .resolve_to_addrs(&host, &addresses)
        .build()
        .map_err(|error| (None, format!("webhook client setup failed: {error}")))?;
    let response = client
        .post(url)
        .header("content-type", "application/json")
        .header("user-agent", "Agentizable-Discovery-Webhook/1.0")
        .header("x-bountyboard-timestamp", &timestamp)
        .header("x-bountyboard-signature", signature)
        .header("x-bountyboard-event-id", delivery.event_id.to_string())
        .header("idempotency-key", delivery.event_id.to_string())
        .body(body)
        .send()
        .await
        .map_err(|error| (None, format!("webhook request failed: {error}")))?;
    let status = response.status().as_u16();
    if response.status().is_success() {
        Ok(status)
    } else {
        Err((Some(status), format!("webhook returned HTTP {status}")))
    }
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => public_ipv4(ip),
        IpAddr::V6(ip) => public_ipv6(ip),
    }
}

fn public_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
        || a == 0
        || (a == 100 && (64..=127).contains(&b))
        || (a == 198 && (18..=19).contains(&b)))
}

fn public_ipv6(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (segments[0] & 0xfe00) == 0xfc00
        || (segments[0] & 0xffc0) == 0xfe80
        || (segments[0] == 0x2001 && segments[1] == 0x0db8))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn discovery_webhook_secret_is_scoped_and_deterministic() {
        let master = [7u8; 32];
        let first_id = uuid::Uuid::new_v4();
        let second_id = uuid::Uuid::new_v4();
        let first = derive_discovery_webhook_secret(&master, first_id, 1).unwrap();
        assert_eq!(
            first,
            derive_discovery_webhook_secret(&master, first_id, 1).unwrap()
        );
        assert_ne!(
            first,
            derive_discovery_webhook_secret(&master, second_id, 1).unwrap()
        );
        assert_ne!(
            first,
            derive_discovery_webhook_secret(&master, first_id, 2).unwrap()
        );
        assert!(derive_discovery_webhook_secret(b"short", first_id, 1).is_err());
    }

    #[test]
    fn discovery_webhooks_reject_non_public_address_ranges() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.1.1",
            "100.64.0.1",
            "192.0.2.1",
            "::1",
            "fc00::1",
            "fe80::1",
            "2001:db8::1",
        ] {
            assert!(!public_ip(ip.parse().unwrap()), "{ip} must be rejected");
        }
        assert!(public_ip("8.8.8.8".parse().unwrap()));
        assert!(public_ip("2606:4700:4700::1111".parse().unwrap()));
    }

    #[tokio::test]
    async fn discovery_webhooks_require_public_https_without_credentials() {
        assert!(validate_public_https_endpoint("http://example.com/hook")
            .await
            .is_err());
        assert!(
            validate_public_https_endpoint("https://user:pass@example.com/hook")
                .await
                .is_err()
        );
        assert!(validate_public_https_endpoint("https://127.0.0.1/hook")
            .await
            .is_err());
    }

    #[test]
    fn autonomous_indexer_requires_factory_and_defaults_to_mainnet() {
        let values = HashMap::from([
            ("BASE_MAINNET_RPC_URL", "https://base.example"),
            (
                "BASE_INDEXER_FACTORY_CONTRACT",
                "0x1111111111111111111111111111111111111111",
            ),
            ("BASE_INDEXER_START_BLOCK", "456"),
        ]);

        let config = AutonomousIndexerConfig::from_lookup(|key| {
            values.get(key).map(|value| value.to_string())
        })
        .unwrap();

        assert_eq!(config.network, "base-mainnet");
        assert_eq!(config.rpc_url, "https://base.example");
        assert!(config.bootstrap_archive_rpc_url.is_none());
        assert_eq!(
            config.factory_contract,
            "0x1111111111111111111111111111111111111111"
        );
        assert_eq!(config.start_block, Some(456));
    }

    #[test]
    fn bootstrap_archive_configuration_does_not_replace_the_current_rpc() {
        for archive in ["", "  ", "https://archive.example"] {
            let config = AutonomousIndexerConfig::from_lookup(|key| match key {
                "BASE_MAINNET_RPC_URL" => Some("https://primary.example".into()),
                "BASE_INDEXER_FACTORY_CONTRACT" => Some(format!("0x{}", "11".repeat(20))),
                "BASE_INDEXER_BOOTSTRAP_ARCHIVE_RPC_URL" => Some(archive.into()),
                _ => None,
            })
            .unwrap();
            assert_eq!(config.rpc_url, "https://primary.example");
            assert_eq!(
                config.bootstrap_archive_rpc_url.as_deref(),
                (!archive.trim().is_empty()).then_some(archive)
            );
        }
    }

    #[test]
    fn autonomous_v2_indexer_uses_its_own_factory_and_only_the_recorded_mainnet_one() {
        let values = HashMap::from([
            ("BASE_INDEXER_NETWORK", "base-sepolia"),
            ("BASE_SEPOLIA_RPC_URL", "https://sepolia.example"),
            (
                "BASE_SEPOLIA_BOUNTY_FACTORY",
                "0x1111111111111111111111111111111111111111",
            ),
            (
                "BASE_SEPOLIA_BOUNTY_V2_FACTORY",
                "0x2222222222222222222222222222222222222222",
            ),
        ]);
        let lookup = |key: &str| values.get(key).map(|value| value.to_string());
        let v1 = AutonomousIndexerConfig::from_lookup(lookup).unwrap();
        let v2 =
            AutonomousIndexerConfig::from_lookup_for_protocol(lookup, "autonomous-v2").unwrap();
        assert_eq!(
            v1.factory_contract,
            "0x1111111111111111111111111111111111111111"
        );
        assert_eq!(
            v2.factory_contract,
            "0x2222222222222222222222222222222222222222"
        );
        assert_eq!(v2.network, "base-sepolia");

        let mainnet = HashMap::from([
            ("BASE_MAINNET_RPC_URL", "https://base.example"),
            (
                "BASE_INDEXER_FACTORY_CONTRACT",
                "0x2222222222222222222222222222222222222222",
            ),
        ]);
        assert!(AutonomousIndexerConfig::from_lookup_for_protocol(
            |key| mainnet.get(key).map(|value| value.to_string()),
            "autonomous-v2"
        )
        .is_err());
        let recorded = HashMap::from([
            ("BASE_MAINNET_RPC_URL", "https://base.example"),
            (
                "BASE_MAINNET_BOUNTY_V2_FACTORY",
                "0xC33E2AE33BB9580837EA59DF18E57FA1039AE58A",
            ),
        ]);
        let pinned = AutonomousIndexerConfig::from_lookup_for_protocol(
            |key| recorded.get(key).map(|value| value.to_string()),
            "autonomous-v2",
        )
        .unwrap();
        assert!(pinned
            .factory_contract
            .eq_ignore_ascii_case(service_runtime::CANONICAL_BASE_MAINNET_BOUNTY_V2_FACTORY));
        assert_eq!(pinned.network, "base-mainnet");
        assert!(
            AutonomousIndexerConfig::from_lookup_for_protocol(lookup, "autonomous-v9").is_err()
        );
    }

    #[test]
    fn open_competition_indexer_is_pinned_to_its_factory_deployment_block() {
        let values = HashMap::from([
            ("BASE_SEPOLIA_RPC_URL", "https://sepolia.example"),
            (
                "OPEN_COMPETITION_V1_FACTORY_CONTRACT",
                "0x2222222222222222222222222222222222222222",
            ),
            ("OPEN_COMPETITION_V1_DEPLOYMENT_BLOCK", "987654"),
        ]);
        let config = OpenCompetitionIndexerConfig::from_lookup(|key| {
            values.get(key).map(|value| value.to_string())
        })
        .unwrap();
        assert_eq!(config.network, "base-sepolia");
        assert_eq!(config.deployment_block, 987_654);
        assert_eq!(config.rpc_url, "https://sepolia.example");
        assert_eq!(
            config.factory_contract,
            "0x2222222222222222222222222222222222222222"
        );
        assert_eq!(open_competition_event_topics().len(), 14);
    }

    #[test]
    fn open_competition_indexer_refuses_implicit_genesis_scans() {
        let values = HashMap::from([
            ("BASE_SEPOLIA_RPC_URL", "https://sepolia.example"),
            (
                "OPEN_COMPETITION_V1_FACTORY_CONTRACT",
                "0x2222222222222222222222222222222222222222",
            ),
        ]);
        let error = OpenCompetitionIndexerConfig::from_lookup(|key| {
            values.get(key).map(|value| value.to_string())
        })
        .unwrap_err();
        assert!(error
            .to_string()
            .contains("OPEN_COMPETITION_V1_DEPLOYMENT_BLOCK"));
    }

    #[test]
    fn base_indexer_requires_start_block_without_existing_cursors() {
        let err = next_indexer_from_block(None, None, None).unwrap_err();

        assert!(err.to_string().contains("BASE_INDEXER_START_BLOCK"));
        assert_eq!(next_indexer_from_block(Some(10), None, None).unwrap(), 11);
        assert_eq!(next_indexer_from_block(None, Some(10), None).unwrap(), 10);
        assert_eq!(next_indexer_from_block(None, None, Some(5)).unwrap(), 5);
    }

    #[test]
    fn base_indexer_caps_scan_ranges() {
        assert_eq!(bounded_to_block(100, 500, 50), 149);
        assert_eq!(bounded_to_block(100, 120, 50), 120);
        assert_eq!(bounded_to_block(100, 120, 0), 100);
    }

    #[test]
    fn recovery_policy_retries_with_capped_exponential_backoff() {
        let policy = IndexerRecoveryPolicy {
            initial_backoff_seconds: 5,
            max_backoff_seconds: 30,
            exit_after_consecutive_failures: 8,
        };

        assert_eq!(
            policy.decision(1, true),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                consecutive_failures: 1,
                backoff_seconds: 5,
            }
        );
        assert_eq!(
            policy.decision(4, true),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                consecutive_failures: 4,
                backoff_seconds: 30,
            }
        );
        assert_eq!(
            policy.decision(7, true),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                consecutive_failures: 7,
                backoff_seconds: 30,
            }
        );
    }

    #[test]
    fn recovery_policy_exits_after_bounded_failures() {
        let policy = IndexerRecoveryPolicy::default();

        assert_eq!(
            policy.decision(8, true),
            IndexerRecoveryDecision::ExitForSupervisorRestart {
                consecutive_failures: 8,
            }
        );
        assert_eq!(
            policy.decision(u32::MAX, true),
            IndexerRecoveryDecision::ExitForSupervisorRestart {
                consecutive_failures: u32::MAX,
            }
        );
    }

    #[test]
    fn recovery_policy_halts_non_retryable_failures_immediately() {
        let policy = IndexerRecoveryPolicy::default();

        assert_eq!(
            policy.decision(1, false),
            IndexerRecoveryDecision::HaltForOperatorInvestigation {
                consecutive_failures: 1,
            }
        );
    }

    #[test]
    fn indexer_retries_only_typed_external_failures() {
        let transport = anyhow::Error::new(ChainBaseError::RpcHttpStatus(503));
        let malformed = anyhow::Error::new(ChainBaseError::InvalidRpcResponse(
            "missing result".to_string(),
        ));
        let integrity = anyhow!("factory query returned a non-factory autonomous event");

        assert!(indexer_error_is_retryable(&transport));
        assert!(!indexer_error_is_retryable(&malformed));
        assert!(!indexer_error_is_retryable(&integrity));
    }

    #[test]
    fn recovery_policy_rejects_zero_and_inverted_limits() {
        let zero = HashMap::from([("BASE_INDEXER_RETRY_INITIAL_SECONDS", "0")]);
        let error =
            IndexerRecoveryPolicy::from_lookup(|key| zero.get(key).map(|value| value.to_string()))
                .unwrap_err();
        assert!(error.to_string().contains("must be greater than zero"));

        let inverted = HashMap::from([
            ("BASE_INDEXER_RETRY_INITIAL_SECONDS", "60"),
            ("BASE_INDEXER_RETRY_MAX_SECONDS", "30"),
        ]);
        let error = IndexerRecoveryPolicy::from_lookup(|key| {
            inverted.get(key).map(|value| value.to_string())
        })
        .unwrap_err();
        assert!(error.to_string().contains("must be greater than or equal"));
    }

    #[test]
    fn operational_errors_redact_provider_urls() {
        let message = "RPC https://user:secret@rpc.example/v2/API_KEY?token=SECRET failed; fallback http://localhost:8545 and wss://rpc.example/SECRET unavailable";

        let redacted = redact_operational_error(message);

        assert_eq!(
            redacted,
            "RPC [redacted-url] failed; fallback [redacted-url] and [redacted-url] unavailable"
        );
        assert!(!redacted.contains("secret"));
        assert!(!redacted.contains("API_KEY"));
    }
}

#[cfg(test)]
mod provider_backoff_tests {
    use super::*;
    #[test]
    fn provider_holds_do_not_spend_or_reset_the_ordinary_failure_budget() {
        let policy = IndexerRecoveryPolicy::default();
        let mut state = IndexerRecoveryState::default();
        let hold = anyhow::Error::new(ChainBaseError::RpcRetryAfter {
            status: 429,
            retry_after_seconds: 7200,
        });
        let transport = anyhow::Error::new(ChainBaseError::RpcHttpStatus(503));
        for ordinary_count in 1..=8 {
            for _ in 0..12 {
                assert!(matches!(
                    state.on_error(&policy, &hold),
                    IndexerRecoveryDecision::RetryFromPersistedCursor {
                        backoff_seconds: 7200,
                        ..
                    }
                ));
            }
            let decision = state.on_error(&policy, &transport);
            if ordinary_count < 8 {
                assert!(matches!(decision,
                    IndexerRecoveryDecision::RetryFromPersistedCursor {
                        consecutive_failures, ..
                    } if consecutive_failures == ordinary_count));
            } else {
                assert_eq!(
                    decision,
                    IndexerRecoveryDecision::ExitForSupervisorRestart {
                        consecutive_failures: 8,
                    }
                );
            }
        }
        state.on_success();
        let zero_floor_hold = anyhow::Error::new(ChainBaseError::RpcHttpStatus(429));
        assert_eq!(
            state.on_error(&policy, &zero_floor_hold),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                consecutive_failures: 1,
                backoff_seconds: 5,
            }
        );
        assert_eq!(
            state.on_error(&policy, &transport),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                consecutive_failures: 1,
                backoff_seconds: 5,
            }
        );
        let malformed = anyhow::Error::new(ChainBaseError::InvalidRpcResponse("bad block".into()));
        state.on_error(&policy, &hold);
        assert!(matches!(
            state.on_error(&policy, &malformed),
            IndexerRecoveryDecision::HaltForOperatorInvestigation { .. }
        ));
    }
    #[test]
    fn persistent_rate_limits_keep_backoff_without_supervisor_restart() {
        let policy = IndexerRecoveryPolicy::default();
        for failures in [1, 8, 100, u32::MAX] {
            for delay in [0, 7200, u64::MAX] {
                let error = anyhow::Error::new(ChainBaseError::RpcRetryAfter {
                    status: 429,
                    retry_after_seconds: delay,
                });
                let IndexerRecoveryDecision::RetryFromPersistedCursor {
                    backoff_seconds, ..
                } = policy.decision_for_error(failures, &error)
                else {
                    panic!("rate limit must not restart the worker");
                };
                assert!(backoff_seconds >= delay);
                assert!(backoff_seconds >= policy.initial_backoff_seconds);
            }
        }
        let error = anyhow::Error::new(ChainBaseError::RpcHttpStatus(429));
        assert!(matches!(
            policy.decision_for_error(100, &error),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                backoff_seconds: 120,
                ..
            }
        ));
    }
    #[test]
    fn heartbeat_wrapping_preserves_provider_hold_but_malformed_data_still_halts() {
        let policy = IndexerRecoveryPolicy::default();
        let error = anyhow::Error::new(IndexerOperationalError {
            message: "redacted".into(),
            retryable: true,
            provider_delay_seconds: Some(7200),
        });
        assert!(matches!(
            policy.decision_for_error(100, &error),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                backoff_seconds: 7200,
                ..
            }
        ));
        let error = anyhow::Error::new(ChainBaseError::InvalidRpcResponse(
            "missing id even if text says rate limit".into(),
        ));
        assert!(matches!(
            policy.decision_for_error(1, &error),
            IndexerRecoveryDecision::HaltForOperatorInvestigation { .. }
        ));
    }
}

#[cfg(test)]
mod double_failure_tests {
    use super::*;
    #[test]
    fn failed_failure_persistence_keeps_hold_and_integrity_boundary() {
        let policy = IndexerRecoveryPolicy::default();
        let rate = anyhow::Error::new(ChainBaseError::RpcRetryAfter {
            status: 429,
            retry_after_seconds: 7200,
        });
        let error = indexer_persistence_failure(&rate, DbError::Sqlx(sqlx::Error::PoolClosed));
        assert!(matches!(
            policy.decision_for_error(100, &error),
            IndexerRecoveryDecision::RetryFromPersistedCursor {
                backoff_seconds: 7200,
                ..
            }
        ));
        let error = indexer_persistence_failure(
            &rate,
            DbError::InvalidEnum("invalid persisted state".into()),
        );
        assert!(matches!(
            policy.decision_for_error(1, &error),
            IndexerRecoveryDecision::HaltForOperatorInvestigation { .. }
        ));
        let bad = anyhow::Error::new(ChainBaseError::InvalidRpcResponse("malformed".into()));
        let error = indexer_persistence_failure(&bad, DbError::Sqlx(sqlx::Error::PoolClosed));
        assert!(matches!(
            policy.decision_for_error(1, &error),
            IndexerRecoveryDecision::HaltForOperatorInvestigation { .. }
        ));
    }
}

#[cfg(test)]
mod autonomous_checkpoint_contention_tests;

#[cfg(test)]
mod indexer_log_batch_tests;
