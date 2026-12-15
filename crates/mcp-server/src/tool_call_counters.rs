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

    #[cfg(test)]
    fn reset_for_test(&self) {
        let mut guard = self
            .by_name
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.clear();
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
/// No-ops for non-canonical names. Never accepts or stores call arguments.
pub fn record(tool_name: &str) {
    if !is_canonical_tool_name(tool_name) {
        return;
    }
    counters().record(tool_name);
}

/// Privacy-safe aggregate snapshot: tool name → call count only.
#[cfg(test)]
pub fn snapshot() -> BTreeMap<String, u64> {
    counters().snapshot()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_only_canonical_tool_names_without_payloads() {
        counters().reset_for_test();

        record("get_bounty_feed");
        record("get_bounty_feed");
        record("prepare_bounty_post");
        record("");
        record("Get_Bounty_Feed");
        record("get_bounty_feed;drop table");
        record("user@example.com");
        record("sk-live-secret-value");
        record(&"a".repeat(129));
        record("ok_tool_1");

        let counts = snapshot();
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
        counters().reset_for_test();
        record("zeta_tool");
        record("alpha_tool");
        record("alpha_tool");
        let names: Vec<_> = snapshot().into_keys().collect();
        assert_eq!(
            names,
            vec!["alpha_tool".to_string(), "zeta_tool".to_string()]
        );
        assert_eq!(snapshot().get("alpha_tool"), Some(&2));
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
}
