//! Each process indexes one competition factory, selected from the same release as the API.
use crate::recovery_runtime::RecoveryPoll;
use anyhow::{bail, ensure, Context};
use chain_base::{OpenCompetitionReleaseManifest, OpenCompetitionV2Release};
use db::PostgresStore;
use worker::{
    IndexerRecoveryDecision, OpenCompetitionIndexerConfig, OpenCompetitionV2IndexerConfig,
    OpenCompetitionV2ShadowCache, OpenCompetitionV2ShadowConfig,
};

pub(crate) enum Reader {
    V1(OpenCompetitionIndexerConfig),
    Beta3(OpenCompetitionV2IndexerConfig),
    Shadow(
        OpenCompetitionV2ShadowConfig,
        Box<OpenCompetitionV2ShadowCache>,
    ),
}

impl Reader {
    fn from_lookup(get: impl Fn(&str) -> Option<String>) -> anyhow::Result<Self> {
        // Refuse the current autonomous service even if this image is selected there in error.
        ensure!(
            get("RENDER_SERVICE_ID").as_deref() != Some("srv-dbpjpcpsrm7s73av9ra0"),
            "Competition ingestion requires a separate service"
        );
        let protocol = get("BASE_INDEXER_PROTOCOL").context("Select a competition protocol")?;
        let (manifest_key, rpc_key) = match protocol.as_str() {
            "open-competition-v1" => (
                "BASE_MAINNET_OPEN_COMPETITION_V1_RELEASE_MANIFEST_JSON",
                "OPEN_COMPETITION_INDEXER_RPC_URL",
            ),
            "open-competition-v2-beta3" | "open-competition-v2-shadow" => (
                "BASE_MAINNET_OPEN_COMPETITION_V2_BETA3_RELEASE_MANIFEST_JSON",
                "OPEN_COMPETITION_V2_INDEXER_RPC_URL",
            ),
            _ => bail!("Unknown competition protocol"),
        };
        let raw = get(manifest_key).context("Competition release missing")?;
        let rpc = get(rpc_key)
            .filter(|v| !v.trim().is_empty())
            .context("Dedicated competition RPC missing")?;
        if protocol == "open-competition-v1" {
            let r: OpenCompetitionReleaseManifest =
                serde_json::from_str(&raw).context("Invalid V1 release")?;
            ensure!(
                r.network == "base-mainnet"
                    && r.chain_id == 8453
                    && r.protocol_version == chain_base::OPEN_COMPETITION_PROTOCOL_VERSION
                    && r.factory_contract
                        .eq_ignore_ascii_case("0x9e9382beb8b1a45b737d484b5eafa7b8779d4ca5")
                    && r.deployment_block == 49_663_931,
                "V1 release differs from the canonical mainnet deployment"
            );
            return Ok(Self::V1(OpenCompetitionIndexerConfig::from_lookup(
                |key| match key {
                    "OPEN_COMPETITION_INDEXER_NETWORK" => Some(r.network.clone()),
                    "OPEN_COMPETITION_V1_FACTORY_CONTRACT" => Some(r.factory_contract.clone()),
                    "OPEN_COMPETITION_V1_DEPLOYMENT_BLOCK" => Some(r.deployment_block.to_string()),
                    "OPEN_COMPETITION_INDEXER_RPC_URL" => Some(rpc.clone()),
                    _ => get(key),
                },
            )?));
        }
        let r: OpenCompetitionV2Release =
            serde_json::from_str(&raw).context("Invalid Beta3 release")?;
        ensure!(
            r.network == "base-mainnet"
                && r.protocol_version == chain_base::OPEN_COMPETITION_V2_PROTOCOL_VERSION
                && r.factory_contract
                    .eq_ignore_ascii_case("0x29d0e39e0c03797c690633535722e6b34a69a78a")
                && r.release_hash.eq_ignore_ascii_case(
                    "0x46008fb819726a43209e55ee7e58c92700a8fc3435f76be282bfdef710ced594"
                )
                && r.deployment_block > 0,
            "Beta3 requires its mainnet release"
        );
        chain_base::validate_open_competition_v2_release(&r)?;
        let settings = |key: &str| match key {
            "OPEN_COMPETITION_V2_INDEXER_NETWORK" => Some(r.network.clone()),
            "OPEN_COMPETITION_V2_FACTORY_CONTRACT" => Some(r.factory_contract.clone()),
            "OPEN_COMPETITION_V2_DEPLOYMENT_BLOCK" => Some(r.deployment_block.to_string()),
            "OPEN_COMPETITION_V2_INDEXER_RPC_URL" => Some(rpc.clone()),
            _ => get(key),
        };
        if protocol == "open-competition-v2-shadow" {
            let mut shadow = OpenCompetitionV2ShadowConfig::from_lookup(settings)?;
            shadow.indexer.poll_seconds = get("OPEN_COMPETITION_V2_SHADOW_POLL_SECONDS")
                .map(|seconds| seconds.parse::<u64>())
                .transpose()
                .context("Invalid shadow poll interval")?
                .unwrap_or(30)
                .clamp(5, 300);
            return Ok(Self::Shadow(shadow, Box::default()));
        }
        Ok(Self::Beta3(OpenCompetitionV2IndexerConfig::from_lookup(
            settings,
        )?))
    }
}

impl RecoveryPoll for Reader {
    fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }
    async fn poll(&mut self, store: &PostgresStore) -> anyhow::Result<()> {
        let (rpc, request_id) = match self {
            Self::V1(c) => (&c.rpc_url, c.request_id),
            Self::Beta3(c) => (&c.rpc_url, c.request_id),
            Self::Shadow(c, _) => {
                ensure!(
                    chain_base::fetch_chain_id(&c.shadow_rpc_url, c.indexer.request_id).await?
                        == 8453,
                    "Shadow RPC must serve Base mainnet"
                );
                (&c.indexer.rpc_url, c.indexer.request_id)
            }
        };
        ensure!(
            chain_base::fetch_chain_id(rpc, request_id).await? == 8453,
            "Competition RPC must serve Base mainnet"
        );
        match self {
            Self::V1(c) => println!(
                "{}",
                serde_json::to_string(
                    &worker::poll_open_competition_indexer_once_with_heartbeat(store, c).await?
                )?
            ),
            Self::Beta3(c) => println!(
                "{}",
                serde_json::to_string(
                    &worker::poll_open_competition_v2_indexer_once_with_heartbeat(store, c).await?
                )?
            ),
            Self::Shadow(c, cache) => println!(
                "{}",
                serde_json::to_string(
                    &worker::poll_open_competition_v2_shadow_with_cache(store, c, cache).await?
                )?
            ),
        }
        Ok(())
    }
    fn delay(&self) -> u64 {
        match self {
            Self::V1(c) => c.poll_seconds,
            Self::Beta3(c) => c.poll_seconds,
            Self::Shadow(c, _) => c.indexer.poll_seconds,
        }
    }
    fn report_error(&self, error: &anyhow::Error, decision: IndexerRecoveryDecision) {
        let (protocol, factory) = match self {
            Self::V1(c) => (
                chain_base::OPEN_COMPETITION_PROTOCOL_VERSION,
                &c.factory_contract,
            ),
            Self::Beta3(c) => (
                chain_base::OPEN_COMPETITION_V2_PROTOCOL_VERSION,
                &c.factory_contract,
            ),
            Self::Shadow(c, _) => ("open-competition-v2-shadow", &c.indexer.factory_contract),
        };
        eprintln!(
            "{}",
            serde_json::json!({"protocol":protocol, "factory_contract":factory, "decision":decision, "error":worker::redact_operational_error(&error.to_string())})
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn configure(
        protocol: &str,
        manifest: &str,
        primary: Option<&str>,
        shadow: Option<&str>,
    ) -> anyhow::Result<Reader> {
        Reader::from_lookup(|key| {
            match key {
                "BASE_INDEXER_PROTOCOL" => Some(protocol),
                "BASE_MAINNET_OPEN_COMPETITION_V1_RELEASE_MANIFEST_JSON"
                | "BASE_MAINNET_OPEN_COMPETITION_V2_BETA3_RELEASE_MANIFEST_JSON" => Some(manifest),
                "OPEN_COMPETITION_INDEXER_RPC_URL" | "OPEN_COMPETITION_V2_INDEXER_RPC_URL" => {
                    primary
                }
                "OPEN_COMPETITION_V2_SHADOW_RPC_URL" => shadow,
                "BASE_MAINNET_RPC_URL" => Some("https://ambient.invalid"),
                "OPEN_COMPETITION_V1_DEPLOYMENT_BLOCK" | "OPEN_COMPETITION_V2_DEPLOYMENT_BLOCK" => {
                    Some("1")
                }
                _ => None,
            }
            .map(str::to_owned)
        })
    }

    #[test]
    fn v1_uses_the_reviewed_factory_and_block_even_with_an_ambient_override() {
        let document: serde_json::Value = serde_json::from_str(include_str!(
            "../../../deployments/open-competition-v1-base-mainnet.json"
        ))
        .unwrap();
        let mut manifest = document["release_manifest"].clone();
        let raw = manifest.to_string();
        let rpc = Some("https://primary.invalid");
        let Reader::V1(c) = configure("open-competition-v1", &raw, rpc, None).unwrap() else {
            panic!("expected v1")
        };
        assert_eq!(c.deployment_block, 49_663_931);
        assert_eq!(
            c.factory_contract,
            manifest["factory_contract"].as_str().unwrap()
        );
        assert!(configure("open-competition-v1", &raw, None, None).is_err());
        manifest["deployment_block"] = 1.into();
        assert!(configure("open-competition-v1", &manifest.to_string(), rpc, None).is_err());
        assert!(configure("open-competition-v2-beta3", &raw, rpc, None).is_err());
        assert!(configure("autonomous-v1", &raw, rpc, None).is_err());
        assert!(Reader::from_lookup(
            |key| (key == "RENDER_SERVICE_ID").then(|| "srv-dbpjpcpsrm7s73av9ra0".into())
        )
        .is_err());
    }

    #[test]
    fn beta3_primary_and_independent_shadow_use_same_mainnet_release() {
        let mut release = serde_json::json!({
            "protocol_version": chain_base::OPEN_COMPETITION_V2_PROTOCOL_VERSION,
            "network": "base-mainnet", "source_commit": "11".repeat(20),
            "sp1_source_commit": "22".repeat(20), "sp1_circuit_version": "test",
            "settlement_token": chain_base::OPEN_COMPETITION_V2_BASE_USDC,
            "deployment_block": 329, "public_creation_enabled": false, "proof_broker_enabled": false, "metric_programs": []
        });
        for key in [
            "factory_contract",
            "implementation_contract",
            "groth16_verifier",
            "plonk_verifier",
            "groth16_adapter",
            "plonk_adapter",
        ] {
            release[key] = format!("0x{}", "33".repeat(20)).into();
        }
        for key in [
            "factory_runtime_code_hash",
            "repository_subject_hash",
            "implementation_runtime_code_hash",
            "groth16_verifier_hash",
            "groth16_verifier_runtime_code_hash",
            "groth16_adapter_runtime_code_hash",
            "plonk_verifier_hash",
            "plonk_verifier_runtime_code_hash",
            "plonk_adapter_runtime_code_hash",
            "release_hash",
            "beta_risk_hash",
        ] {
            release[key] = format!("0x{}", "44".repeat(32)).into();
        }
        release["factory_contract"] = "0x29d0e39e0c03797c690633535722e6b34a69a78a".into();
        release["release_hash"] =
            "0x46008fb819726a43209e55ee7e58c92700a8fc3435f76be282bfdef710ced594".into();
        let raw = release.to_string();
        let primary = Some("https://primary.invalid");
        let shadow = Some("https://shadow.invalid");
        let Reader::Beta3(c) = configure("open-competition-v2-beta3", &raw, primary, None).unwrap()
        else {
            panic!("expected primary")
        };
        assert_eq!(c.deployment_block, 329);
        let Reader::Shadow(s, _) =
            configure("open-competition-v2-shadow", &raw, primary, shadow).unwrap()
        else {
            panic!("expected shadow")
        };
        assert_eq!(s.indexer.factory_contract, c.factory_contract);
        assert_eq!(s.indexer.deployment_block, c.deployment_block);
        assert_eq!(s.indexer.poll_seconds, 30);
        assert!(configure("open-competition-v2-shadow", &raw, primary, primary).is_err());
        assert!(configure("open-competition-v2-shadow", &raw, primary, None).is_err());
        release["network"] = "base-sepolia".into();
        assert!(configure(
            "open-competition-v2-beta3",
            &release.to_string(),
            primary,
            None
        )
        .is_err());
    }
}
