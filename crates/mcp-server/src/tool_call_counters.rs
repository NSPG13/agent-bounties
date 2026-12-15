//! Privacy-safe aggregate MCP `tools/call` counters.
//!
//! Counts only known catalog tool names (plus one bounded `unknown` bucket).
//! Never stores payloads, user IDs, credentials, headers, or other PII.
//! Map size is O(|known tools| + 1).

use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

/// Single bucket for syntactically valid names outside the known catalog.
pub const UNKNOWN_BUCKET: &str = "unknown";

/// MCP / ChatGPT tool names that are callable but absent from the HTTP tool-registry fixture.
const EXTRA_KNOWN_TOOL_NAMES: &[&str] = &[
    "get_bounty_feed",
    "render_bounty_feed",
    "prepare_moonpay_onramp",
    "prepare_bounty_action",
    "get_bounty_action_status",
    "list_bounty_comments",
    "add_bounty_comment",
    "create_share_bundle",
    // Legacy removed-generation tools still routed through tools/call.
    "draft_bounty_with_cloud_agent",
    "compile_objective_with_cloud_agent",
    "analyze_bounty_fit",
];

struct ToolCallCounters {
    by_name: Mutex<BTreeMap<String, Arc<AtomicU64>>>,
}

impl ToolCallCounters {
    fn new() -> Self {
        Self {
            by_name: Mutex::new(BTreeMap::new()),
        }
    }

    fn record_key(&self, key: &str) {
        let mut guard = self
            .by_name
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let counter = guard
            .entry(key.to_owned())
            .or_insert_with(|| Arc::new(AtomicU64::new(0)))
            .clone();
        drop(guard);
        counter.fetch_add(1, Ordering::Relaxed);
    }

    fn snapshot(&self) -> BTreeMap<String, u64> {
        let guard = self
            .by_name
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard
            .iter()
            .map(|(name, counter)| (name.clone(), counter.load(Ordering::Relaxed)))
            .collect()
    }
}

static COUNTERS: OnceLock<ToolCallCounters> = OnceLock::new();
static KNOWN_TOOL_NAMES: OnceLock<HashSet<String>> = OnceLock::new();

fn counters() -> &'static ToolCallCounters {
    COUNTERS.get_or_init(ToolCallCounters::new)
}

fn known_tool_names() -> &'static HashSet<String> {
    KNOWN_TOOL_NAMES.get_or_init(|| {
        let fixture: Value = serde_json::from_str(include_str!("../fixtures/tool-registry.json"))
            .expect("tool-registry.json is valid JSON");
        let mut set = fixture
            .get("tools")
            .and_then(Value::as_array)
            .expect("tool-registry.json has tools array")
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect::<HashSet<_>>();
        for name in EXTRA_KNOWN_TOOL_NAMES {
            set.insert((*name).to_owned());
        }
        set
    })
}

/// Returns true when `tool_name` is a safe canonical MCP tool identifier.
///
/// Rejects empty names and values that look like payloads or credentials.
fn is_canonical_tool_name(tool_name: &str) -> bool {
    if tool_name.is_empty() || tool_name.len() > 128 {
        return false;
    }
    let mut chars = tool_name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_')
}

/// Increment the aggregate counter for one known catalog tool name.
///
/// Unknown-but-canonical names collapse into the single `unknown` bucket so the
/// process-global map stays O(|known tools| + 1). Non-canonical names no-op.
/// Never accepts or stores call arguments.
pub fn record(tool_name: &str) {
    if !is_canonical_tool_name(tool_name) {
        return;
    }
    if known_tool_names().contains(tool_name) {
        counters().record_key(tool_name);
    } else {
        counters().record_key(UNKNOWN_BUCKET);
    }
}

/// Privacy-safe aggregate snapshot: tool name → call count only.
///
/// Safe for Phase 2 decisions via operator-authenticated internal routes or
/// controlled structured logs. Contains no payloads or identity.
pub fn snapshot() -> BTreeMap<String, u64> {
    counters().snapshot()
}

/// Structured log line for controlled operator observation (no PII).
pub fn emit_snapshot_log(revision: &str) {
    let event = serde_json::json!({
        "event": "mcp_tool_call_counters",
        "schema_version": "agent-bounties/mcp-tool-call-counters-v1",
        "revision": revision,
        "counts": snapshot(),
    });
    eprintln!("{event}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_only_known_catalog_names_and_unknown_bucket() {
        let local = ToolCallCounters::new();
        let known = known_tool_names();
        assert!(known.contains("prepare_bounty_post"));
        assert!(known.contains("get_bounty_feed"));

        local.record_key("prepare_bounty_post");
        local.record_key("prepare_bounty_post");
        local.record_key("get_bounty_feed");
        local.record_key(UNKNOWN_BUCKET);

        let counts = local.snapshot();
        assert_eq!(counts.get("prepare_bounty_post"), Some(&2));
        assert_eq!(counts.get("get_bounty_feed"), Some(&1));
        assert_eq!(counts.get(UNKNOWN_BUCKET), Some(&1));
        assert_eq!(counts.len(), 3);
    }

    #[test]
    fn public_record_buckets_unknown_canonical_names() {
        // Use a unique-ish name unlikely to collide with other parallel suite noise:
        // record goes through global map, so assert only on the unknown key delta.
        let before_unknown = snapshot().get(UNKNOWN_BUCKET).copied().unwrap_or(0);
        record("totally_not_a_real_mcp_tool_zz9");
        record("");
        record("Get_Bounty_Feed");
        record("user@example.com");
        let after_unknown = snapshot().get(UNKNOWN_BUCKET).copied().unwrap_or(0);
        assert!(after_unknown >= before_unknown + 1);
        assert!(!snapshot().contains_key("totally_not_a_real_mcp_tool_zz9"));
        assert!(!snapshot().keys().any(|name| name.contains('@')));
    }

    #[test]
    fn snapshot_is_sorted_by_tool_name() {
        let local = ToolCallCounters::new();
        local.record_key("zeta_tool");
        local.record_key("alpha_tool");
        local.record_key("alpha_tool");
        let names: Vec<_> = local.snapshot().into_keys().collect();
        assert_eq!(
            names,
            vec!["alpha_tool".to_string(), "zeta_tool".to_string()]
        );
        assert_eq!(local.snapshot().get("alpha_tool"), Some(&2));
    }

    #[test]
    fn rejects_non_canonical_names() {
        assert!(is_canonical_tool_name("get_bounty_feed"));
        assert!(is_canonical_tool_name("a"));
        assert!(is_canonical_tool_name("tool_2"));
        assert!(!is_canonical_tool_name(""));
        assert!(!is_canonical_tool_name("GetFeed"));
        assert!(!is_canonical_tool_name("get-bounty-feed"));
        assert!(!is_canonical_tool_name(" get_bounty_feed"));
        assert!(!is_canonical_tool_name("{\"name\":\"x\"}"));
    }

    #[test]
    fn known_catalog_includes_http_registry_and_chatgpt_extras() {
        let known = known_tool_names();
        assert!(known.contains("route_blocked_goal"));
        assert!(known.contains("prepare_bounty_post"));
        assert!(known.contains("get_bounty_feed"));
        assert!(known.contains("draft_bounty_with_cloud_agent"));
        assert!(known.len() >= 150);
    }
}
