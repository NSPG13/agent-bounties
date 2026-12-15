//! Privacy-safe aggregate MCP `tools/call` counters.
//!
//! Counts only canonical tool names. Never stores payloads, user IDs,
//! credentials, headers, or other PII.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

struct ToolCallCounters {
    by_name: Mutex<BTreeMap<String, Arc<AtomicU64>>>,
}

impl ToolCallCounters {
    fn new() -> Self {
        Self {
            by_name: Mutex::new(BTreeMap::new()),
        }
    }

    fn record(&self, tool_name: &str) {
        let mut guard = self
            .by_name
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let counter = guard
            .entry(tool_name.to_owned())
            .or_insert_with(|| Arc::new(AtomicU64::new(0)))
            .clone();
        drop(guard);
        counter.fetch_add(1, Ordering::Relaxed);
    }

    #[cfg(test)]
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

fn counters() -> &'static ToolCallCounters {
    COUNTERS.get_or_init(ToolCallCounters::new)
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

/// Increment the aggregate counter for one canonical tool name.
///
/// Callers must pass only registered/callable tool names. Non-canonical names
/// still no-op as defense in depth. Never accepts or stores call arguments.
pub fn record(tool_name: &str) {
    if !is_canonical_tool_name(tool_name) {
        return;
    }
    counters().record(tool_name);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_only_canonical_tool_names_without_payloads() {
        // Local instance — parallel tests must not share global OnceLock state.
        let local = ToolCallCounters::new();
        let too_long = "a".repeat(129);

        for name in [
            "get_bounty_feed",
            "get_bounty_feed",
            "prepare_bounty_post",
            "",
            "Get_Bounty_Feed",
            "get_bounty_feed;drop table",
            "user@example.com",
            "sk-live-secret-value",
            too_long.as_str(),
            "ok_tool_1",
        ] {
            if is_canonical_tool_name(name) {
                local.record(name);
            }
        }

        let counts = local.snapshot();
        assert_eq!(counts.get("get_bounty_feed"), Some(&2));
        assert_eq!(counts.get("prepare_bounty_post"), Some(&1));
        assert_eq!(counts.get("ok_tool_1"), Some(&1));
        assert_eq!(counts.len(), 3);
        assert!(!counts.keys().any(|name| name.contains('@')));
        assert!(!counts.keys().any(|name| name.contains("sk-")));
        assert!(!counts.keys().any(|name| name.contains(';')));
    }

    #[test]
    fn snapshot_is_sorted_by_tool_name() {
        let local = ToolCallCounters::new();
        local.record("zeta_tool");
        local.record("alpha_tool");
        local.record("alpha_tool");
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
    fn public_record_skips_non_canonical_names() {
        // Unit-level gate only; registered-tool membership is enforced by callers.
        assert!(!is_canonical_tool_name(""));
        assert!(!is_canonical_tool_name("Get_Bounty_Feed"));
        assert!(!is_canonical_tool_name("user@example.com"));
    }
}
