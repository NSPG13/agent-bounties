//! A journal is never evidence of zero funding. Contract-backed drafts require
//! a current, certified Base projection, independently of the client's status.
use super::{autonomous_event_from_row, PostgresStore};
use chain_base::{
    build_autonomous_bounty_feed, AutonomousBountyEvent, AutonomousBountyEventKind as Kind,
};
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{PgConnection, Row};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// Server-observed heads and configured factories. Never accepted from a client.
pub struct DraftChainHeads {
    pub factories: Vec<String>,
    pub safe: u64,
    pub latest: u64,
    pub expires_at: DateTime<Utc>,
}

impl PostgresStore {
    // Avoid an RPC read on the normal saved-draft path. This is only a hint:
    // the actual decision is repeated from the locked row before deletion.
    pub async fn needs_draft_chain_check(
        &self,
        owner: &str,
        operation: Option<Uuid>,
    ) -> Result<bool, sqlx::Error> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM site_posting_drafts
            WHERE account_id=$1 AND ($2::uuid IS NULL OR operation_id=$2)
              AND updated_at <= now() - interval '7 days'
              AND recovery_state ? 'bounty_contract'
              AND recovery_state->>'phase' IN ('prepared','creation_confirmed'))",
        )
        .bind(owner)
        .bind(operation)
        .fetch_one(&self.pool)
        .await
    }
}

fn candidate(state: &Value) -> bool {
    let Some(fields) = state.as_object() else {
        return false;
    };
    if fields.keys().any(|k| {
        !matches!(
            k.as_str(),
            "phase"
                | "transactions"
                | "bounty_contract"
                | "bounty_id"
                | "display_context"
                | "error_capture_version"
                | "terms_hash"
                | "authorizationIssued"
                | "wallet_method"
        )
    }) || fields
        .get("authorizationIssued")
        .is_some_and(|v| v != false)
    {
        return false;
    }
    let Some(txs) = state["transactions"].as_array() else {
        return false;
    };
    match state["phase"].as_str() {
        Some("prepared") => txs.is_empty() && !fields.contains_key("wallet_method"),
        Some("creation_confirmed") => fields.contains_key("bounty_contract") && txs.len() <= 1,
        _ => false,
    }
}

fn zero_funding(state: &Value, events: Vec<AutonomousBountyEvent>) -> bool {
    // A creation receipt can explain a recorded transaction. Any other hash,
    // batch ID, funding log (even zero), or later lifecycle step keeps recovery.
    let Some(created) = events
        .iter()
        .find(|e| e.kind == Kind::CanonicalBountyCreated)
    else {
        return false;
    };
    if events.iter().any(|e| {
        !matches!(
            e.kind,
            Kind::CanonicalBountyCreated
                | Kind::CanonicalBountyTermsCommitted
                | Kind::CanonicalBountyEconomicsConfigured
                | Kind::CanonicalBountyVerificationConfigured
                | Kind::CanonicalBountyPlatformFeeConfigured
                | Kind::CanonicalBountyClaimEligibilityConfigured
        )
    }) || state["transactions"].as_array().is_none_or(|txs| {
        txs.iter().any(|tx| {
            tx.as_str()
                .is_none_or(|hash| !hash.eq_ignore_ascii_case(&created.tx_hash))
        })
    }) {
        return false;
    }
    let Ok(feed) = build_autonomous_bounty_feed(events, [], false) else {
        return false;
    };
    matches!(feed.as_slice(), [item] if item.funded_amount == "0" && item.status == "open"
        && state["bounty_id"].as_str().is_some_and(|id| id.eq_ignore_ascii_case(&item.bounty_id))
        && state["bounty_contract"].as_str().is_some_and(|addr| addr.eq_ignore_ascii_case(&item.bounty_contract)))
}

/// One batched read for the whole page. Re-read the same revisions, bindings
/// and relay reservations when called inside the owner-locked delete transaction.
pub(super) async fn deletable(
    conn: &mut PgConnection,
    owner: &str,
    revisions: &[(Uuid, i64)],
    heads: Option<&DraftChainHeads>,
) -> Result<HashSet<Uuid>, sqlx::Error> {
    let (ids, versions): (Vec<_>, Vec<_>) = revisions.iter().copied().unzip();
    let rows = sqlx::query("SELECT d.operation_id, d.recovery_state,
                d.updated_at <= clock_timestamp() - interval '7 days' AS idle
            FROM site_posting_drafts d JOIN unnest($2::uuid[], $3::bigint[]) r(operation_id, revision)
                USING (operation_id, revision)
            WHERE d.account_id=$1
              AND NOT EXISTS (SELECT 1 FROM site_posting_material_destinations m
                  WHERE m.account_id=$1 AND m.operation_id=d.operation_id)
              AND NOT EXISTS (SELECT 1 FROM posting_authorization_retirements a
                  WHERE a.account_id=$1 AND a.operation_id=d.operation_id)
              AND NOT EXISTS (SELECT 1 FROM posting_creation_relays p
                  WHERE p.account_id=$1 AND p.operation_id=d.operation_id)")
        .bind(owner).bind(ids).bind(versions).fetch_all(&mut *conn).await?;
    let mut allowed = HashSet::new();
    let mut pending = HashMap::new();
    for row in rows {
        let id: Uuid = row.try_get("operation_id")?;
        let state: Value = row.try_get("recovery_state")?;
        if !super::site_posting_draft_has_wallet_activity(&state) {
            allowed.insert(id);
        } else if row.try_get::<bool, _>("idle")? && candidate(&state) {
            if state.get("bounty_contract").is_none() {
                allowed.insert(id);
            } else if state["bounty_contract"].is_string() && state["bounty_id"].is_string() {
                pending.insert(id, state);
            }
        }
    }
    let Some(heads) =
        heads.filter(|h| !pending.is_empty() && h.safe <= h.latest && h.expires_at > Utc::now())
    else {
        return Ok(allowed);
    };
    let (Ok(safe), Ok(latest)) = (i64::try_from(heads.safe), i64::try_from(heads.latest)) else {
        return Ok(allowed);
    };
    // Require the reader, checkpoint and event set in one statement snapshot.
    // A missing/failed reader or a cursor even one safe block behind is insufficient.
    let rows = sqlx::query("SELECT d.operation_id, e.id, e.log_key, e.tx_hash, e.block_number,
               e.log_index, e.contract_address, e.bounty_id, e.kind, e.data, e.occurred_at,
               c.block_number AS certified_through
        FROM site_posting_drafts d
        JOIN autonomous_bounty_events a ON a.network='base-mainnet'
          AND a.kind='canonical_bounty_created' AND a.contract_address=ANY($3)
          AND lower(a.data->>'bounty_contract')=lower(d.recovery_state->>'bounty_contract')
          AND a.bounty_id=lower(d.recovery_state->>'bounty_id')
        JOIN autonomous_canonical_checkpoints c ON c.network=a.network AND c.factory_contract=a.contract_address
        JOIN base_indexer_heartbeats h ON h.network=a.network AND h.escrow_contract=a.contract_address
        JOIN base_log_cursors l ON l.network=h.network AND l.escrow_contract=h.escrow_contract
        JOIN autonomous_bounty_events e ON e.network=a.network AND e.bounty_id=a.bounty_id
          AND e.contract_address IN (a.contract_address, lower(a.data->>'bounty_contract'))
        WHERE d.account_id=$1 AND d.operation_id=ANY($2)
          AND NOT c.invalidated AND c.block_number=l.last_scanned_block
          AND a.block_number <= $4
          AND NOT EXISTS (
              SELECT 1 FROM autonomous_bounty_events other
              WHERE other.network=a.network AND other.kind='canonical_bounty_created'
                AND other.id<>a.id AND lower(other.data->>'bounty_contract')=lower(a.data->>'bounty_contract')
          )
          AND l.last_scanned_block BETWEEN $4 AND $5
          AND h.persisted_cursor_block BETWEEN $4 AND l.last_scanned_block
          AND h.latest_block BETWEEN h.persisted_cursor_block AND $5
          AND h.confirmed_to_block BETWEEN $4 AND h.persisted_cursor_block
          AND h.completed_at BETWEEN clock_timestamp()-interval '90 seconds' AND clock_timestamp()
          AND h.error_message IS NULL AND (h.status='success' OR
            (h.status='skipped' AND h.skipped_reason='no confirmed blocks are ready to scan'))")
        .bind(owner).bind(pending.keys().copied().collect::<Vec<_>>()).bind(&heads.factories)
        .bind(safe).bind(latest).fetch_all(conn).await?;
    let mut histories: HashMap<Uuid, Vec<AutonomousBountyEvent>> = HashMap::new();
    for row in rows {
        let id = row.try_get("operation_id")?;
        let certified: i64 = row.try_get("certified_through")?;
        match autonomous_event_from_row(row) {
            Ok(e) if e.block_number <= certified as u64 => histories.entry(id).or_default().push(e),
            _ => {
                pending.remove(&id);
            }
        }
    }
    for (id, events) in histories {
        if pending
            .get(&id)
            .is_some_and(|state| zero_funding(state, events))
            && Utc::now() < heads.expires_at
        {
            allowed.insert(id);
        }
    }
    Ok(allowed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::PostingDraftError;
    use serde_json::json;

    #[test]
    fn only_idle_preparation_or_provable_creation_can_be_considered() {
        assert!(candidate(&json!({"phase":"prepared","transactions":[]})));
        for phase in [
            "pending",
            "submitted",
            "authorized",
            "sending",
            "signing",
            "batch_submitted",
            "v2_allowance_sending",
            "v2_creation_pending",
            "funding_confirmed",
            "unknown",
        ] {
            assert!(
                !candidate(&json!({"phase":phase,"transactions":[]})),
                "{phase}"
            );
        }
        for extra in [
            json!({"transactions":["pending"]}),
            json!({"authorizationIssued":true}),
            json!({"submission_attempt_id":"reserved"}),
            json!({"continuation_hash":"signed"}),
            json!({"wallet_method":"eth_sendTransaction"}),
            json!({"unknown":"new state"}),
        ] {
            let mut state = json!({"phase":"prepared","transactions":[]});
            state
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            assert!(!candidate(&state));
        }
    }

    #[tokio::test]
    #[ignore = "requires isolated local AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn delete_rechecks_certified_zero_funding_and_pending_activity() {
        let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
        crate::test_support::assert_isolated_security_database(&url);
        let admin = sqlx::PgPool::connect(&url).await.unwrap();
        let schema = format!("draft_{}", Uuid::new_v4().simple());
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&admin)
            .await
            .unwrap();
        let opts = url
            .parse::<sqlx::postgres::PgConnectOptions>()
            .unwrap()
            .options([("search_path", schema.as_str())]);
        let pool = sqlx::PgPool::connect_with(opts).await.unwrap();
        let store = PostgresStore::from_pool(pool.clone());
        store.migrate().await.unwrap();
        let factory = format!("0x{}", "11".repeat(20));
        let contract = format!("0x{}", "22".repeat(20));
        let bounty = format!("0x{}", "33".repeat(32));
        let hash = format!("0x{}", "44".repeat(32));
        let owner = "draft-owner";
        let heads = DraftChainHeads {
            safe: 100,
            latest: 105,
            factories: vec![factory.clone()],
            expires_at: Utc::now() + chrono::Duration::minutes(1),
        };
        let prepared = json!({"phase":"prepared","transactions":[]});
        let created = json!({"phase":"creation_confirmed","transactions":[hash],"bounty_id":bounty,"bounty_contract":contract});
        let plain = Uuid::new_v4();
        let active = Uuid::new_v4();
        let other = Uuid::new_v4();
        let pending = Uuid::new_v4();
        let orphan = Uuid::new_v4();
        for (id, state) in [
            (plain, prepared),
            (active, created.clone()),
            (other, created.clone()),
            (
                pending,
                json!({"phase":"creation_confirmed","transactions":["unresolved"],"bounty_id":bounty,"bounty_contract":contract}),
            ),
            (
                orphan,
                json!({"phase":"prepared","transactions":[],"bounty_id":bounty,"bounty_contract":null}),
            ),
        ] {
            store
                .save_site_posting_draft(owner, id, &json!({"id":id}), 0, None, &state)
                .await
                .unwrap();
        }
        async fn eligible(store: &PostgresStore, heads: Option<&DraftChainHeads>) -> HashSet<Uuid> {
            store
                .list_site_posting_drafts_with_heads("draft-owner", 0, heads)
                .await
                .unwrap()
                .into_iter()
                .filter(|r| r.can_delete)
                .map(|r| r.operation_id)
                .collect()
        }
        assert!(eligible(&store, Some(&heads)).await.is_empty());
        sqlx::query(
            "UPDATE site_posting_drafts SET updated_at=now()-interval '7 days' WHERE account_id=$1",
        )
        .bind(owner)
        .execute(&pool)
        .await
        .unwrap();
        assert_eq!(eligible(&store, None).await, HashSet::from([plain]));
        assert!(matches!(
            store.delete_site_posting_draft(owner, active, 1).await,
            Err(PostingDraftError::WalletActivity)
        ));
        store
            .delete_site_posting_draft(owner, plain, 1)
            .await
            .unwrap();
        assert!(store
            .needs_draft_chain_check(owner, Some(active))
            .await
            .unwrap());
        assert!(eligible(&store, Some(&heads)).await.is_empty());
        store
            .upsert_base_log_cursor("base-mainnet", &factory, 100, None)
            .await
            .unwrap();
        sqlx::query("INSERT INTO autonomous_canonical_checkpoints(network,factory_contract,block_number,block_hash) VALUES('base-mainnet',$1,100,$2)")
            .bind(&factory).bind(&hash).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO base_indexer_heartbeats(network,escrow_contract,status,started_at,completed_at,latest_block,confirmed_to_block,persisted_cursor_block) VALUES('base-mainnet',$1,'success',now(),now(),105,100,100)")
            .bind(&factory).execute(&pool).await.unwrap();
        assert!(
            eligible(&store, Some(&heads)).await.is_empty(),
            "no projection"
        );
        for (index,(kind,data)) in [
            (Kind::CanonicalBountyCreated,json!({"creator":factory,"bounty_contract":contract,"target_amount":110,"initial_funding":0})),
            (Kind::CanonicalBountyTermsCommitted,json!({"terms_hash":hash})),
            (Kind::CanonicalBountyEconomicsConfigured,json!({"solver_reward":100,"verifier_reward":10,"claim_bond":10})),
            (Kind::CanonicalBountyVerificationConfigured,json!({"verification_mode":0,"verifier_module":factory})),
        ].into_iter().enumerate() {
            store.upsert_autonomous_bounty_event("base-mainnet",&AutonomousBountyEvent {
                id:Uuid::new_v4(),log_key:format!("event-{index}"),tx_hash:hash.clone(),block_number:90,
                log_index:index as u64,contract_address:factory.clone(),bounty_id:bounty.clone(),kind,data,occurred_at:Utc::now()
            }).await.unwrap();
        }
        assert_eq!(
            eligible(&store, Some(&heads)).await,
            HashSet::from([active, other])
        );
        assert!(eligible(&store, None).await.is_empty());
        for (bad,restore) in [
            ("UPDATE base_indexer_heartbeats SET status='failed'", "UPDATE base_indexer_heartbeats SET status='success'"),
            ("UPDATE base_indexer_heartbeats SET completed_at=now()-interval '1 hour'", "UPDATE base_indexer_heartbeats SET completed_at=now()"),
            ("UPDATE base_indexer_heartbeats SET persisted_cursor_block=99","UPDATE base_indexer_heartbeats SET persisted_cursor_block=100"),
            ("UPDATE autonomous_canonical_checkpoints SET invalidated=true","UPDATE autonomous_canonical_checkpoints SET invalidated=false"),
            ("UPDATE site_posting_drafts SET updated_at=now()","UPDATE site_posting_drafts SET updated_at=now()-interval '80 days'"),
            ("UPDATE autonomous_bounty_events SET data=jsonb_set(data,'{initial_funding}','1') WHERE log_key='event-0'", "UPDATE autonomous_bounty_events SET data=jsonb_set(data,'{initial_funding}','0') WHERE log_key='event-0'"),
            ("UPDATE autonomous_bounty_events SET data=jsonb_set(data,'{initial_funding}','110') WHERE log_key='event-0'", "UPDATE autonomous_bounty_events SET data=jsonb_set(data,'{initial_funding}','0') WHERE log_key='event-0'"),
        ] {
            sqlx::query(bad).execute(&pool).await.unwrap();
            assert!(eligible(&store,Some(&heads)).await.is_empty(),"{bad}");
            assert!(matches!(store.delete_site_posting_draft_with_heads(owner,active,1,Some(&heads)).await,Err(PostingDraftError::WalletActivity)));
            sqlx::query(restore).execute(&pool).await.unwrap();
        }
        assert!(matches!(
            store
                .delete_site_posting_draft_with_heads(owner, active, 2, Some(&heads))
                .await,
            Err(PostingDraftError::Conflict)
        ));
        store
            .delete_site_posting_draft_with_heads(owner, active, 1, Some(&heads))
            .await
            .unwrap();
        store
            .delete_site_posting_draft(owner, active, 1)
            .await
            .unwrap();
        assert!(matches!(
            store
                .save_site_posting_draft(owner, active, &json!({"id":active}), 0, None, &created)
                .await,
            Err(PostingDraftError::Deleted)
        ));
        assert_eq!(eligible(&store, Some(&heads)).await, HashSet::from([other]));
        // Even a contradictory zero-amount funding log arriving after listing blocks deletion.
        store
            .upsert_autonomous_bounty_event(
                "base-mainnet",
                &AutonomousBountyEvent {
                    id: Uuid::new_v4(),
                    log_key: "late".into(),
                    tx_hash: hash,
                    block_number: 95,
                    log_index: 0,
                    contract_address: contract,
                    bounty_id: bounty,
                    kind: Kind::FundingAdded,
                    data: json!({"funded_amount":0}),
                    occurred_at: Utc::now(),
                },
            )
            .await
            .unwrap();
        assert!(matches!(
            store
                .delete_site_posting_draft_with_heads(owner, other, 1, Some(&heads))
                .await,
            Err(PostingDraftError::WalletActivity)
        ));
        assert!(eligible(&store, Some(&heads)).await.is_empty());
        pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
            .execute(&admin)
            .await
            .unwrap();
    }
}
