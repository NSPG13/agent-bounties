use crate::recovery_runtime::RecoveryPoll;
use anyhow::{bail, ensure};
use db::PostgresStore;
use std::env;
use worker::{AutonomousIndexerConfig, IndexerRecoveryDecision};

pub(crate) enum Reader {
    Autonomous(Box<AutonomousIndexerConfig>),
    Creator {
        release: Box<chain_base::creator_open_service::Release>,
        rpc: String,
    },
}
impl RecoveryPoll for Reader {
    fn from_env() -> anyhow::Result<Self> {
        let protocol = env::var("BASE_INDEXER_PROTOCOL").unwrap_or_default();
        match protocol.as_str() {
            "autonomous-v1" | "autonomous-v2" => {
                let config = AutonomousIndexerConfig::from_env_for_protocol(&protocol)
                    .map_err(|_| anyhow::anyhow!("Invalid recovery indexer configuration"))?;
                let factory = if protocol == "autonomous-v1" {
                    service_runtime::CANONICAL_BASE_MAINNET_BOUNTY_FACTORY
                } else {
                    service_runtime::CANONICAL_BASE_MAINNET_BOUNTY_V2_FACTORY
                };
                ensure!(
                    config.network == "base-mainnet"
                        && config.factory_contract.eq_ignore_ascii_case(factory),
                    "Recovery indexer requires the recorded mainnet factory"
                );
                ensure!(
                    protocol != "autonomous-v2" || config.start_block == Some(52_275_492),
                    "Recovery v2 indexer requires its recorded deployment block"
                );
                Ok(Self::Autonomous(Box::new(config)))
            }
            "creator-open-v1" => {
                let raw = env::var("CREATOR_OPEN_RELEASE_JSON")
                    .map_err(|_| anyhow::anyhow!("Recovery creator release missing"))?;
                let release: chain_base::creator_open_service::Release = serde_json::from_str(&raw)
                    .map_err(|_| anyhow::anyhow!("Recovery creator release invalid"))?;
                release
                    .validate()
                    .map_err(|_| anyhow::anyhow!("Recovery creator release invalid"))?;
                ensure!(
                    release.network == "base-mainnet",
                    "Recovery creator release requires mainnet"
                );
                let rpc = env::var("BASE_MAINNET_RPC_URL")
                    .map_err(|_| anyhow::anyhow!("Recovery creator RPC missing"))?;
                ensure!(!rpc.is_empty(), "Recovery creator RPC missing");
                Ok(Self::Creator {
                    release: Box::new(release),
                    rpc,
                })
            }
            _ => bail!("Recovery accepts only autonomous-v1, autonomous-v2 or creator-open-v1"),
        }
    }
    async fn poll(&mut self, store: &PostgresStore) -> anyhow::Result<()> {
        match self {
            Self::Autonomous(config) => {
                let report =
                    worker::poll_autonomous_recovery_once_with_heartbeat(store, config).await?;
                println!("{}", serde_json::to_string(&report)?);
            }
            Self::Creator { release, rpc } => {
                let count = worker::poll_creator_open_indexer(store, release, rpc).await?;
                println!("creator_open_index_updated={count}");
            }
        }
        Ok(())
    }
    fn delay(&self) -> u64 {
        match self {
            Self::Autonomous(config) => config.poll_seconds,
            Self::Creator { .. } => 15,
        }
    }
    fn report_error(&self, error: &anyhow::Error, decision: IndexerRecoveryDecision) {
        match self {
            Self::Creator { release, .. } => eprintln!(
                "{}",
                worker::creator_open_indexer_recovery_report(&release.network, error, decision)
            ),
            Self::Autonomous(config) => eprintln!(
                "{}",
                serde_json::json!({
                    "schema":"agent-bounties/indexer-recovery-v1", "network":config.network,
                    "factory_contract":config.factory_contract,
                    "error":worker::redact_operational_error(&error.to_string()),
                    "safe_head_observation":worker::indexer_safe_head_observation(error), "decision":decision,
                    "evidence_boundary":"Recovery ingests chain evidence without notification enqueue or signing. Existing quarantine remains authoritative."
                })
            ),
        }
    }
}
