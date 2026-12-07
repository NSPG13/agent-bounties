use super::*;
use crate::{
    indexer_error_is_retryable, indexer_safe_head_observation,
    poll_autonomous_indexer_once_with_heartbeat, AutonomousIndexerConfig,
};
use chain_base::{AutonomousBountyEvent, AutonomousBountyEventKind};
use db::PostgresStore;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

const SEPOLIA: u64 = 84_532;
const MAINNET: u64 = 8_453;

fn hash(number: u64, fork: bool) -> String {
    format!("0x{:064x}", number + if fork { 1 << 40 } else { 0 })
}

/// One scripted JSON-RPC endpoint. Every value can change between requests.
struct Rpc {
    url: String,
    chain: Arc<AtomicU64>,
    latest: Arc<AtomicU64>,
    safe: Arc<AtomicU64>,
    /// The safe tag served after `safe_reads_before_switch` safe reads.
    later_safe: Arc<AtomicU64>,
    safe_reads_before_switch: Arc<AtomicU64>,
    /// Blocks at or above this number carry a different hash. Zero is none.
    fork_from: Arc<AtomicU64>,
    time: Arc<AtomicU64>,
    calls: Arc<Mutex<Vec<(String, String)>>>,
    server: tokio::task::JoinHandle<()>,
}

impl Rpc {
    async fn new(chain: u64, latest: u64, safe: u64, time: u64) -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let mut rpc = Self {
            url,
            chain: Arc::new(AtomicU64::new(chain)),
            latest: Arc::new(AtomicU64::new(latest)),
            safe: Arc::new(AtomicU64::new(safe)),
            later_safe: Arc::new(AtomicU64::new(safe)),
            safe_reads_before_switch: Arc::new(AtomicU64::new(u64::MAX)),
            fork_from: Arc::new(AtomicU64::new(0)),
            time: Arc::new(AtomicU64::new(time)),
            calls: Arc::new(Mutex::new(Vec::new())),
            server: tokio::spawn(async {}),
        };
        let (chain, latest, safe, later_safe, switch, fork_from, time, calls) = (
            rpc.chain.clone(),
            rpc.latest.clone(),
            rpc.safe.clone(),
            rpc.later_safe.clone(),
            rpc.safe_reads_before_switch.clone(),
            rpc.fork_from.clone(),
            rpc.time.clone(),
            rpc.calls.clone(),
        );
        let server = tokio::spawn(async move {
            let mut safe_reads = 0_u64;
            loop {
                let (socket, _) = listener.accept().await.unwrap();
                let mut reader = BufReader::new(socket);
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).await.unwrap();
                    if line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse::<usize>().unwrap();
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).await.unwrap();
                let request: serde_json::Value = serde_json::from_slice(&body).unwrap();
                let method = request["method"].as_str().unwrap().to_string();
                let tag = request["params"][0]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();
                calls.lock().unwrap().push((method.clone(), tag.clone()));
                let result = match method.as_str() {
                    "eth_chainId" => {
                        serde_json::json!(format!("0x{:x}", chain.load(Ordering::SeqCst)))
                    }
                    "eth_blockNumber" => {
                        serde_json::json!(format!("0x{:x}", latest.load(Ordering::SeqCst)))
                    }
                    "eth_getLogs" => serde_json::json!([]),
                    "eth_getBlockByNumber" => {
                        let number = if tag == "safe" {
                            safe_reads += 1;
                            if safe_reads > switch.load(Ordering::SeqCst) {
                                later_safe.load(Ordering::SeqCst)
                            } else {
                                safe.load(Ordering::SeqCst)
                            }
                        } else {
                            u64::from_str_radix(tag.strip_prefix("0x").unwrap(), 16).unwrap()
                        };
                        let fork = fork_from.load(Ordering::SeqCst);
                        serde_json::json!({
                            "number": format!("0x{number:x}"),
                            "hash": hash(number, fork != 0 && number >= fork),
                            "timestamp": format!("0x{:x}", time.load(Ordering::SeqCst)),
                        })
                    }
                    other => panic!("unexpected RPC method {other}"),
                };
                let body = serde_json::json!({"jsonrpc":"2.0","id":request["id"],"result":result})
                    .to_string();
                reader
                    .get_mut()
                    .write_all(
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
            }
        });
        rpc.server = server;
        rpc
    }
    fn calls(&self) -> Vec<(String, String)> {
        self.calls.lock().unwrap().clone()
    }
    fn count(&self, method: &str, tag: &str) -> usize {
        self.calls()
            .iter()
            .filter(|(m, t)| m == method && (tag.is_empty() || t == tag))
            .count()
    }
}

impl Drop for Rpc {
    fn drop(&mut self) {
        self.server.abort();
    }
}

fn now() -> u64 {
    u64::try_from(Utc::now().timestamp()).unwrap()
}

fn config(range: &Rpc, head: Option<&Rpc>) -> Config {
    Config {
        group_short_scans: false,
        network: "base-sepolia".into(),
        rpc_url: range.url.clone(),
        bootstrap_archive_rpc_url: None,
        head_rpc_url: head.map(|rpc| rpc.url.clone()),
        factory_contract: format!("0x{}", "61".repeat(20)),
        start_block: None,
        poll_seconds: 15,
        confirmations: 2,
        max_blocks_per_query: 1000,
        request_id: 123,
        public_base_url: "http://localhost".into(),
    }
}

fn identity(number: u64, time: u64) -> BaseBlockIdentity {
    BaseBlockIdentity {
        number,
        hash: hash(number, false),
        timestamp: time,
    }
}

#[test]
fn head_setting_is_https_only_optional_and_never_serialized() {
    assert!(validate_url("https://base.example/rpc").is_ok());
    for bad in [
        "",
        "http://base.example",
        "https://user@base.example",
        "https://user:secret@base.example",
        "https://base.example/#secret",
        " https://base.example",
        "https://base.example ",
        "base.example",
    ] {
        assert!(validate_url(bad).is_err(), "{bad:?}");
    }
    let lookup = |head: Option<&'static str>| {
        move |key: &str| match key {
            "BASE_INDEXER_NETWORK" => Some("base-sepolia".to_string()),
            "BASE_INDEXER_FACTORY_CONTRACT" => Some(format!("0x{}", "61".repeat(20))),
            "BASE_INDEXER_RPC_URL" => Some("https://range.example".to_string()),
            "BASE_INDEXER_HEAD_RPC_URL" => head.map(str::to_string),
            _ => None,
        }
    };
    let unset = AutonomousIndexerConfig::from_lookup(lookup(None)).unwrap();
    assert_eq!(unset.head_rpc_url, None, "unset keeps one provider");
    let set =
        AutonomousIndexerConfig::from_lookup(lookup(Some("https://head.example/key"))).unwrap();
    assert_eq!(
        set.head_rpc_url.as_deref(),
        Some("https://head.example/key")
    );
    for bad in ["", "http://head.example", "https://u:p@head.example"] {
        assert!(
            AutonomousIndexerConfig::from_lookup(lookup(Some(bad))).is_err(),
            "a set but invalid value never falls back to the range provider"
        );
    }
    let json = serde_json::to_string(&set).unwrap();
    assert!(!json.contains("head"), "{json}");
}

#[test]
fn safe_tag_must_be_recent_and_not_from_the_future() {
    let block = identity(10, 1_000);
    for (now, ok) in [(999, false), (1_000, true), (1_300, true), (1_301, false)] {
        let result = fresh(&block, now);
        assert_eq!(result.is_ok(), ok, "now={now}");
        if let Err(error) = result {
            assert!(
                indexer_error_is_retryable(&error),
                "unavailability, not a fork"
            );
            assert!(indexer_safe_head_observation(&error).is_none());
        }
    }
}

#[tokio::test]
async fn without_a_head_provider_nothing_changes_and_no_request_is_added() {
    let range = Rpc::new(SEPOLIA, 102, 99, 10).await;
    let config = config(&range, None);
    let safe = observe(&config).await.unwrap();
    assert_eq!(
        safe,
        identity(99, 10),
        "stale time is not judged without a head provider"
    );
    agree(&config, 100, &hash(100, true)).await.unwrap();
    recheck(&config, &identity(500, 10)).await.unwrap();
    assert_eq!(
        range.calls(),
        vec![("eth_getBlockByNumber".to_string(), "safe".to_string())]
    );
}

#[tokio::test]
async fn head_provider_supplies_the_tag_and_the_range_provider_is_never_asked_for_it() {
    let time = now();
    let range = Rpc::new(SEPOLIA, 102, 90, time).await;
    let head = Rpc::new(SEPOLIA, 102, 100, time).await;
    let safe = observe(&config(&range, Some(&head))).await.unwrap();
    assert_eq!(safe, identity(100, time));
    assert_eq!(range.count("eth_getBlockByNumber", "safe"), 0);
    assert_eq!(
        range.calls(),
        vec![("eth_chainId".to_string(), String::new())]
    );
    assert_eq!(head.count("eth_chainId", ""), 1);
    assert_eq!(head.count("eth_getBlockByNumber", "safe"), 1);
}

#[tokio::test]
async fn split_request_range_is_checked_before_any_head_read() {
    let range = Rpc::new(SEPOLIA, 102, 100, now()).await;
    let head = Rpc::new(SEPOLIA, 102, 100, now()).await;
    let mut cfg = config(&range, Some(&head));
    cfg.request_id = u64::MAX - 40_006;
    assert!(observe(&cfg)
        .await
        .unwrap_err()
        .to_string()
        .contains("request ID"));
    assert_eq!(head.count("eth_chainId", ""), 0);
    cfg.request_id -= 1;
    assert_eq!(observe(&cfg).await.unwrap().number, 100);
}

#[tokio::test]
async fn wrong_network_on_either_provider_stops_before_any_tag_is_read() {
    let time = now();
    for (range_chain, head_chain) in [(SEPOLIA, MAINNET), (MAINNET, SEPOLIA)] {
        let range = Rpc::new(range_chain, 102, 100, time).await;
        let head = Rpc::new(head_chain, 102, 100, time).await;
        let error = observe(&config(&range, Some(&head))).await.unwrap_err();
        assert!(error.to_string().contains("chain mismatch"));
        assert!(
            !indexer_error_is_retryable(&error),
            "configuration, not weather"
        );
        assert_eq!(head.count("eth_getBlockByNumber", ""), 0);
        assert_eq!(range.count("eth_getBlockByNumber", ""), 0);
    }
}

#[tokio::test]
async fn stale_or_future_head_is_a_retryable_hold_not_a_fork() {
    let time = now();
    for head_time in [time - 301, time + 60] {
        let range = Rpc::new(SEPOLIA, 102, 100, time).await;
        let head = Rpc::new(SEPOLIA, 102, 100, head_time).await;
        let error = observe(&config(&range, Some(&head))).await.unwrap_err();
        assert!(error.to_string().contains("stale or in the future"));
        assert!(indexer_error_is_retryable(&error));
        assert_eq!(range.count("eth_getBlockByNumber", ""), 0);
    }
}

#[tokio::test]
async fn checkpoint_must_be_canonical_on_the_head_provider_too() {
    let time = now();
    let range = Rpc::new(SEPOLIA, 102, 100, time).await;
    let head = Rpc::new(SEPOLIA, 102, 100, time).await;
    let config = config(&range, Some(&head));
    agree(&config, 100, &hash(100, false)).await.unwrap();
    head.fork_from.store(100, Ordering::SeqCst);
    let error = agree(&config, 100, &hash(100, false)).await.unwrap_err();
    assert!(error
        .to_string()
        .contains("disagrees with the certified checkpoint"));
    assert!(
        !indexer_error_is_retryable(&error),
        "a fork needs an operator"
    );
    assert_eq!(head.count("eth_getBlockByNumber", "0x64"), 2);
    assert!(
        range.calls().is_empty(),
        "the range hash check stays where it was"
    );
}

#[tokio::test]
async fn boundary_is_rechecked_on_the_head_provider_before_any_write() {
    let time = now();
    let range = Rpc::new(SEPOLIA, 130, 100, time).await;
    let head = Rpc::new(SEPOLIA, 130, 120, time).await;
    let config = config(&range, Some(&head));
    let anchor = identity(120, time);

    // Unchanged tag: the safe response itself is the identity. One request.
    recheck(&config, &anchor).await.unwrap();
    assert_eq!(head.calls().len(), 1);

    // The tag advanced during the scan: the exact boundary is read as well.
    head.safe.store(125, Ordering::SeqCst);
    head.later_safe.store(125, Ordering::SeqCst);
    recheck(&config, &anchor).await.unwrap();
    assert_eq!(head.count("eth_getBlockByNumber", "0x78"), 1);

    // The tag moved behind the boundary: hold and retry, write nothing.
    head.safe.store(119, Ordering::SeqCst);
    let error = recheck(&config, &anchor).await.unwrap_err();
    assert!(error.to_string().contains("moved behind the scan boundary"));
    assert!(indexer_error_is_retryable(&error));

    // The boundary block changed on the head provider: reorganization.
    for safe in [120, 125] {
        head.safe.store(safe, Ordering::SeqCst);
        head.fork_from.store(120, Ordering::SeqCst);
        let error = recheck(&config, &anchor).await.unwrap_err();
        assert!(error.to_string().contains("changed during scan"));
        assert!(!indexer_error_is_retryable(&error));
    }
    head.fork_from.store(0, Ordering::SeqCst);

    // A head that stopped advancing in time is a hold, not a success.
    head.time.store(time - 301, Ordering::SeqCst);
    let stale_anchor = identity(120, time - 301);
    let error = recheck(&config, &stale_anchor).await.unwrap_err();
    assert!(indexer_error_is_retryable(&error));
    assert!(
        range.calls().is_empty(),
        "the range provider was already read twice by the scan"
    );
}

// ---------------------------------------------------------------------------
// Whole polls against PostgreSQL. Same fixture shape as the safe-head tests:
// one certified checkpoint at block 100 and one stored creation event.
// ---------------------------------------------------------------------------

struct Fixture {
    admin: sqlx::PgPool,
    pool: sqlx::PgPool,
    schema: String,
    store: PostgresStore,
    config: Config,
    range: Rpc,
    head: Rpc,
}

impl Fixture {
    async fn new(range_safe: u64, head_safe: u64, latest: u64) -> Self {
        let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
        db::test_support::assert_isolated_security_database(&url);
        let admin = sqlx::PgPool::connect(&url).await.unwrap();
        let schema = format!("head_split_{}", uuid::Uuid::new_v4().simple());
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&admin)
            .await
            .unwrap();
        let options = url
            .parse::<sqlx::postgres::PgConnectOptions>()
            .unwrap()
            .options([("search_path", schema.as_str())]);
        let pool = sqlx::PgPool::connect_with(options).await.unwrap();
        let store = PostgresStore::from_pool(pool.clone());
        store.migrate().await.unwrap();
        let time = now();
        let range = Rpc::new(SEPOLIA, latest, range_safe, time).await;
        let head = Rpc::new(SEPOLIA, latest, head_safe, time).await;
        let config = config(&range, Some(&head));
        let event = AutonomousBountyEvent {
            id: uuid::Uuid::new_v4(),
            log_key: "head-split-creation".into(),
            tx_hash: format!("0x{}", "62".repeat(32)),
            block_number: 50,
            log_index: 0,
            contract_address: config.factory_contract.clone(),
            bounty_id: format!("0x{}", "63".repeat(32)),
            kind: AutonomousBountyEventKind::CanonicalBountyCreated,
            data: serde_json::json!({"bounty_contract":format!("0x{}","64".repeat(20))}),
            occurred_at: Utc::now(),
        };
        store
            .upsert_autonomous_bounty_event(&config.network, &event)
            .await
            .unwrap();
        store
            .commit_autonomous_canonical_checkpoint(
                &config.network,
                &config.factory_contract,
                None,
                None,
                &identity(100, time),
                None,
            )
            .await
            .unwrap();
        Self {
            admin,
            pool,
            schema,
            store,
            config,
            range,
            head,
        }
    }
    async fn history(&self) -> serde_json::Value {
        sqlx::query_scalar(
            "SELECT jsonb_agg(to_jsonb(e) ORDER BY log_key) FROM autonomous_bounty_events e",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }
    /// Stored events without the block-time columns. A successful poll may
    /// confirm an old event's block time, but only after both hash checks.
    async fn events(&self) -> serde_json::Value {
        sqlx::query_scalar(
            "SELECT jsonb_agg(to_jsonb(e) - 'occurred_at' - 'block_time_verified' ORDER BY log_key) FROM autonomous_bounty_events e",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }
    async fn block_time_verified(&self) -> bool {
        sqlx::query_scalar("SELECT bool_and(block_time_verified) FROM autonomous_bounty_events")
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
    async fn checkpoint(&self) -> serde_json::Value {
        sqlx::query_scalar("SELECT to_jsonb(c) FROM autonomous_canonical_checkpoints c")
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
    async fn cursor(&self) -> u64 {
        self.store
            .get_base_log_cursor(&self.config.network, &self.config.factory_contract)
            .await
            .unwrap()
            .unwrap()
            .last_scanned_block
    }
    async fn heartbeat(&self) -> db::BaseIndexerHeartbeat {
        self.store
            .get_base_indexer_heartbeat(&self.config.network, &self.config.factory_contract)
            .await
            .unwrap()
            .unwrap()
    }
    async fn poll(&self) -> anyhow::Result<crate::AutonomousIndexerPollReport> {
        poll_autonomous_indexer_once_with_heartbeat(&self.store, &self.config).await
    }
    async fn close(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {} CASCADE", self.schema))
            .execute(&self.admin)
            .await
            .unwrap();
        self.admin.close().await;
    }
}

#[tokio::test]
#[ignore = "requires isolated local PostgreSQL"]
async fn range_provider_safe_flapping_no_longer_fails_a_reader_with_a_dedicated_head() {
    // Production shape: the range provider answers `safe` from a backend one
    // batch behind the certified checkpoint. The head provider is current.
    let f = Fixture::new(98, 100, 102).await;
    let (events, checkpoint) = (f.events().await, f.checkpoint().await);
    assert!(!f.block_time_verified().await);
    for _ in 0..3 {
        let report = f.poll().await.unwrap();
        assert_eq!(
            report.skipped_reason.as_deref(),
            Some("no confirmed blocks are ready to scan")
        );
        assert_eq!(report.persisted_cursor_block, Some(100));
        let heartbeat = f.heartbeat().await;
        assert_eq!(heartbeat.status, "skipped");
        assert!(heartbeat.error_message.is_none());
    }
    assert_eq!(f.range.count("eth_getBlockByNumber", "safe"), 0);
    assert_eq!(f.head.count("eth_getBlockByNumber", "safe"), 3);
    assert_eq!(
        f.range.count("eth_getBlockByNumber", "0x64"),
        3,
        "the stored hash is still revalidated on the range provider every poll"
    );
    assert_eq!(f.head.count("eth_getBlockByNumber", "0x64"), 3);
    assert_eq!(
        (f.events().await, f.checkpoint().await),
        (events, checkpoint)
    );
    assert!(
        f.block_time_verified().await,
        "block times are confirmed once both providers revalidated the checkpoint"
    );
    assert_eq!(f.head.count("eth_getBlockByNumber", "0x32"), 0);

    // The same range provider alone still fails closed exactly as before.
    let mut alone = f.config.clone();
    alone.head_rpc_url = None;
    let error = poll_autonomous_indexer_once_with_heartbeat(&f.store, &alone)
        .await
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(indexer_safe_head_observation(&error)).unwrap(),
        serde_json::json!({"checkpoint_block":100,"provider_safe_block":98})
    );
    assert_eq!(f.heartbeat().await.status, "failed");
    f.close().await;
}

#[tokio::test]
#[ignore = "requires isolated local PostgreSQL"]
async fn head_provider_behind_the_checkpoint_still_fails_closed_with_the_same_evidence() {
    let f = Fixture::new(100, 99, 102).await;
    let (history, checkpoint) = (f.history().await, f.checkpoint().await);
    let error = f.poll().await.unwrap_err();
    assert!(indexer_error_is_retryable(&error));
    assert_eq!(
        serde_json::to_value(indexer_safe_head_observation(&error)).unwrap(),
        serde_json::json!({"checkpoint_block":100,"provider_safe_block":99})
    );
    let heartbeat = f.heartbeat().await;
    assert_eq!(heartbeat.status, "failed");
    assert!(heartbeat.error_message.is_some());
    assert!(f
        .store
        .list_autonomous_bounty_events(&f.config.network)
        .await
        .is_err());
    assert_eq!(
        (f.history().await, f.checkpoint().await),
        (history, checkpoint)
    );
    assert_eq!(f.cursor().await, 100);
    assert_eq!(
        f.range.calls(),
        vec![
            ("eth_blockNumber".to_string(), String::new()),
            ("eth_chainId".to_string(), String::new())
        ],
        "no exact header, logs or backfill while the tag is behind"
    );
    assert_eq!(f.head.count("eth_getBlockByNumber", "0x64"), 0);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires isolated local PostgreSQL"]
async fn providers_disagreeing_on_the_checkpoint_certify_nothing_and_quarantine_nothing() {
    let f = Fixture::new(100, 100, 102).await;
    let (history, checkpoint) = (f.history().await, f.checkpoint().await);
    f.head.fork_from.store(100, Ordering::SeqCst);
    let error = f.poll().await.unwrap_err();
    assert!(!indexer_error_is_retryable(&error));
    assert!(error
        .to_string()
        .contains("disagrees with the certified checkpoint"));
    assert_eq!(f.heartbeat().await.status, "failed");
    assert_eq!(
        f.checkpoint().await,
        checkpoint,
        "only the range hash check may quarantine"
    );
    assert_eq!(f.checkpoint().await["invalidated"], false);
    assert_eq!(f.history().await, history, "no timestamp backfill either");
    assert_eq!(f.range.count("eth_getLogs", ""), 0);

    // A changed hash on the range provider is still the existing quarantine.
    f.head.fork_from.store(0, Ordering::SeqCst);
    f.range.fork_from.store(100, Ordering::SeqCst);
    let error = f.poll().await.unwrap_err();
    assert!(error.to_string().contains("chain reorganization detected"));
    assert_eq!(f.checkpoint().await["invalidated"], true);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires isolated local PostgreSQL"]
async fn a_scan_commits_only_while_both_providers_hold_the_same_safe_boundary() {
    // New safe blocks 101..=120 exist; the range provider's own tag is behind.
    let f = Fixture::new(98, 120, 130).await;
    let events = f.events().await;

    // Reorganization on the head provider at the boundary: nothing is written.
    f.head.fork_from.store(120, Ordering::SeqCst);
    let error = f.poll().await.unwrap_err();
    assert!(error.to_string().contains("changed during scan"));
    assert!(!indexer_error_is_retryable(&error));
    assert_eq!(f.cursor().await, 100);
    assert_eq!(f.checkpoint().await["block_number"], 100);
    f.head.fork_from.store(0, Ordering::SeqCst);

    // The tag moves behind the boundary between the first read and the write.
    let reads = u64::try_from(f.head.count("eth_getBlockByNumber", "safe")).unwrap();
    f.head.later_safe.store(110, Ordering::SeqCst);
    f.head
        .safe_reads_before_switch
        .store(reads + 1, Ordering::SeqCst);
    let error = f.poll().await.unwrap_err();
    assert!(error.to_string().contains("moved behind the scan boundary"));
    assert!(indexer_error_is_retryable(&error));
    assert_eq!(f.cursor().await, 100);
    assert_eq!(f.checkpoint().await["block_number"], 100);
    assert_eq!(f.heartbeat().await.status, "failed");
    f.head.later_safe.store(120, Ordering::SeqCst);

    // Agreement: the scan is admitted exactly to the head provider's tag.
    let report = f.poll().await.unwrap();
    assert_eq!(report.from_block, Some(101));
    assert_eq!(report.to_block, Some(120));
    assert_eq!(report.persisted_cursor_block, Some(120));
    assert_eq!(f.cursor().await, 120);
    let checkpoint = f.checkpoint().await;
    assert_eq!(checkpoint["block_number"], 120);
    assert_eq!(checkpoint["block_hash"], hash(120, false));
    assert_eq!(checkpoint["invalidated"], false);
    let heartbeat = f.heartbeat().await;
    assert_eq!(heartbeat.status, "success");
    assert!(heartbeat.error_message.is_none());
    assert_eq!(f.events().await, events, "empty ranges add no event");
    assert_eq!(f.range.count("eth_getBlockByNumber", "safe"), 0);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires isolated local PostgreSQL"]
async fn wrong_network_head_reads_no_block_and_writes_only_the_failure() {
    let f = Fixture::new(100, 100, 102).await;
    let (history, checkpoint) = (f.history().await, f.checkpoint().await);
    f.head.chain.store(MAINNET, Ordering::SeqCst);
    let error = f.poll().await.unwrap_err();
    assert!(error.to_string().contains("chain mismatch"));
    assert!(!indexer_error_is_retryable(&error));
    assert_eq!(f.head.count("eth_getBlockByNumber", ""), 0);
    assert_eq!(f.range.count("eth_getBlockByNumber", ""), 0);
    assert_eq!(f.heartbeat().await.status, "failed");
    assert_eq!(
        (f.history().await, f.checkpoint().await),
        (history, checkpoint)
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires isolated local PostgreSQL"]
async fn legacy_cursor_is_not_certified_until_the_head_provider_agrees() {
    let f = Fixture::new(98, 120, 130).await;
    // Simulate a pre-checkpoint database in this test's own isolated schema.
    sqlx::raw_sql(
        "DELETE FROM autonomous_bounty_events; DELETE FROM autonomous_canonical_checkpoints;",
    )
    .execute(&f.pool)
    .await
    .unwrap();
    assert_eq!(f.cursor().await, 100);
    f.head.fork_from.store(100, Ordering::SeqCst);
    let error = f.poll().await.unwrap_err();
    assert!(
        error.to_string().contains("disagrees") || error.to_string().contains("boundary changed"),
        "{error}"
    );
    assert_eq!(f.cursor().await, 100);
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM autonomous_canonical_checkpoints")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(count, 0, "disagreement must precede durable certification");
    f.head.fork_from.store(0, Ordering::SeqCst);
    let reads = u64::try_from(f.head.count("eth_getBlockByNumber", "safe")).unwrap();
    f.head
        .safe_reads_before_switch
        .store(reads + 1, Ordering::SeqCst);
    f.head.later_safe.store(99, Ordering::SeqCst);
    let error = f.poll().await.unwrap_err();
    assert!(
        error.to_string().contains("behind the legacy cursor"),
        "{error}"
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM autonomous_canonical_checkpoints")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    assert_eq!(f.cursor().await, 100);
    f.head.later_safe.store(120, Ordering::SeqCst);
    assert_eq!(f.poll().await.unwrap().persisted_cursor_block, Some(120));
    f.close().await;
}
