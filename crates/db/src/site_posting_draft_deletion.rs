//! A wallet journal cannot prove a project was never created. Require both a
//! fresh index and an empty address at the observed Base head for legacy sends.
use super::PostgresStore;
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{PgConnection, Row};
use std::collections::{BTreeSet, HashSet};
use uuid::Uuid;

/// Server-observed heads and configured factories. Never accepted from a client.
pub struct DraftChainHeads {
    pub factories: Vec<String>,
    pub vacant_contracts: BTreeSet<String>,
    pub safe: u64,
    pub latest: u64,
    pub expires_at: DateTime<Utc>,
}

impl PostgresStore {
    // Avoid an RPC read on the normal saved-draft path. This is only a hint:
    // the actual decision is repeated from the locked row before deletion.
    pub async fn draft_chain_check_targets(
        &self,
        owner: &str,
        operation: Option<Uuid>,
        offset: u32,
    ) -> Result<BTreeSet<String>, sqlx::Error> {
        // Page before filtering so offsets match list_site_posting_drafts_with_heads.
        let rows = sqlx::query_scalar::<_, Value>(
            "SELECT recovery_state FROM (
                SELECT recovery_state, updated_at FROM site_posting_drafts d
                WHERE account_id=$1 AND ($2::uuid IS NULL OR operation_id=$2)
                  AND NOT EXISTS (SELECT 1 FROM posting_authorization_retirements r
                     WHERE r.account_id=d.account_id AND r.operation_id=d.operation_id)
                  AND (expires_at > now() OR recovery_state ? 'bounty_id')
                ORDER BY updated_at DESC, operation_id DESC LIMIT 51 OFFSET $3
            ) page WHERE updated_at <= now() - interval '7 days'
              AND recovery_state->>'phase'='sending'",
        )
        .bind(owner)
        .bind(operation)
        .bind(i64::from(offset))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .filter_map(|state| match candidate(state) {
                Some(Candidate::LegacySend { contract, .. }) => Some(contract),
                _ => None,
            })
            .collect())
    }
}

#[derive(Debug, PartialEq)]
enum Candidate {
    Prepared,
    LegacySend { contract: String, bounty: String },
}

fn nonzero_hex(value: &Value, bytes: usize) -> Option<String> {
    let hex = value.as_str()?.strip_prefix("0x")?;
    (hex.len() == 2 * bytes
        && hex.bytes().all(|b| b.is_ascii_hexdigit())
        && hex.bytes().any(|b| b != b'0'))
    .then(|| format!("0x{}", hex.to_ascii_lowercase()))
}

fn candidate(state: &Value) -> Option<Candidate> {
    let fields = state.as_object()?;
    if !state["transactions"].as_array()?.is_empty()
        || fields.keys().any(|k| {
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
        })
    {
        return None;
    }
    match state["phase"].as_str()? {
        "prepared"
            if !fields.contains_key("wallet_method")
                && !fields.contains_key("bounty_id")
                && !fields.contains_key("bounty_contract")
                && fields.get("authorizationIssued").is_none_or(|v| v == false) =>
        {
            Some(Candidate::Prepared)
        }
        "sending"
            if state["authorizationIssued"] == true
                && matches!(
                    state["wallet_method"].as_str(),
                    Some("wallet_sendCalls" | "eth_sendTransaction")
                ) =>
        {
            Some(Candidate::LegacySend {
                contract: nonzero_hex(&state["bounty_contract"], 20)?,
                bounty: nonzero_hex(&state["bounty_id"], 32)?,
            })
        }
        _ => None,
    }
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
    let mut pending = Vec::new();
    let mut contracts = Vec::new();
    let mut bounties = Vec::new();
    for row in rows {
        let id: Uuid = row.try_get("operation_id")?;
        let state: Value = row.try_get("recovery_state")?;
        if !super::site_posting_draft_has_wallet_activity(&state) {
            allowed.insert(id);
        } else if row.try_get::<bool, _>("idle")? {
            match candidate(&state) {
                Some(Candidate::Prepared) => {
                    allowed.insert(id);
                }
                Some(Candidate::LegacySend { contract, bounty })
                    if heads.is_some_and(|h| h.vacant_contracts.contains(&contract)) =>
                {
                    pending.push(id);
                    contracts.push(contract);
                    bounties.push(bounty);
                }
                _ => {}
            }
        }
    }
    let Some(heads) = heads.filter(|h| {
        !pending.is_empty()
            && !h.factories.is_empty()
            && h.safe > 0
            && h.safe <= h.latest
            && h.expires_at > Utc::now()
    }) else {
        return Ok(allowed);
    };
    let (Ok(safe), Ok(latest)) = (i64::try_from(heads.safe), i64::try_from(heads.latest)) else {
        return Ok(allowed);
    };
    // Require the reader, checkpoint and event set in one statement snapshot.
    // A missing/failed reader or a cursor even one safe block behind is insufficient.
    let vacant = sqlx::query_scalar::<_, Uuid>(
        "SELECT d.operation_id FROM unnest($1::uuid[], $2::text[], $3::text[])
           AS d(operation_id, contract, bounty)
         WHERE NOT EXISTS (
            SELECT 1 FROM autonomous_bounty_events e WHERE e.network='base-mainnet'
              AND (lower(e.bounty_id)=d.bounty OR lower(e.contract_address)=d.contract
                   OR lower(e.data->>'bounty_contract')=d.contract)
         ) AND NOT EXISTS (
            SELECT 1 FROM unnest($4::text[]) AS required(factory) WHERE NOT EXISTS (
              SELECT 1 FROM autonomous_canonical_checkpoints c
              JOIN base_indexer_heartbeats h ON h.network=c.network AND h.escrow_contract=c.factory_contract
              JOIN base_log_cursors l ON l.network=h.network AND l.escrow_contract=h.escrow_contract
              WHERE c.network='base-mainnet' AND c.factory_contract=required.factory
                AND NOT c.invalidated AND c.block_number=l.last_scanned_block
                AND l.last_scanned_block BETWEEN $5 AND $6
                AND h.persisted_cursor_block BETWEEN $5 AND l.last_scanned_block
                AND h.latest_block BETWEEN h.persisted_cursor_block AND $6
                AND h.confirmed_to_block BETWEEN $5 AND h.persisted_cursor_block
                AND h.completed_at BETWEEN clock_timestamp()-interval '90 seconds' AND clock_timestamp()
                AND h.error_message IS NULL AND (h.status='success' OR
                    (h.status='skipped' AND h.skipped_reason='no confirmed blocks are ready to scan'))
            )
         )")
        .bind(pending).bind(contracts).bind(bounties).bind(&heads.factories)
        .bind(safe).bind(latest).fetch_all(conn).await?;
    if Utc::now() < heads.expires_at {
        allowed.extend(vacant);
    }
    Ok(allowed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::PostingDraftError;
    use chain_base::{AutonomousBountyEvent, AutonomousBountyEventKind as Kind};
    use serde_json::json;

    #[test]
    fn only_preparation_or_legacy_wallet_sends_can_be_considered() {
        assert_eq!(
            candidate(&json!({"phase":"prepared","transactions":[]})),
            Some(Candidate::Prepared)
        );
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
                candidate(&json!({"phase":phase,"transactions":[]})).is_none(),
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
            assert!(candidate(&state).is_none());
        }
    }

    fn legacy_send(bounty: &str, contract: &str) -> Value {
        json!({"phase":"sending","transactions":[],"bounty_id":bounty,
            "bounty_contract":contract,"wallet_method":"wallet_sendCalls",
            "authorizationIssued":true,"error_capture_version":1})
    }

    #[test]
    fn legacy_send_rejects_incomplete_or_reserved_operations() {
        let state = legacy_send(
            &format!("0x{}", "AB".repeat(32)),
            &format!("0x{}", "CD".repeat(20)),
        );
        assert_eq!(
            candidate(&state),
            Some(Candidate::LegacySend {
                contract: format!("0x{}", "cd".repeat(20)),
                bounty: format!("0x{}", "ab".repeat(32))
            })
        );
        for extra in [
            json!({"phase":"creation_confirmed"}),
            json!({"phase":"funding_confirmed"}),
            json!({"authorizationIssued":false}),
            json!({"authorizationIssued":"true"}),
            json!({"transactions":["wallet-batch"]}),
            json!({"wallet_method":"hosted_creation_relay"}),
            json!({"wallet_method":"eth_signTypedData_v4"}),
            json!({"transactions":null}),
            json!({"submission_attempt_id":"reserved"}),
            json!({"continuation_hash":"signed"}),
            json!({"bounty_contract":null}),
            json!({"bounty_id":format!("0x{}", "00".repeat(32))}),
            json!({"bounty_contract":format!("0x{}", "GG".repeat(20))}),
            json!({"unknown":true}),
        ] {
            let mut invalid = state.clone();
            invalid
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            assert!(candidate(&invalid).is_none(), "{extra}");
        }
    }

    #[tokio::test]
    #[ignore = "requires isolated local AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn delete_rechecks_uncreated_legacy_send_and_pending_activity() {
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
        let mut heads = DraftChainHeads {
            vacant_contracts: BTreeSet::from([contract.clone()]),
            safe: 100,
            latest: 105,
            factories: vec![factory.clone(), format!("0x{}", "55".repeat(20))],
            expires_at: Utc::now() + chrono::Duration::minutes(1),
        };
        let prepared = json!({"phase":"prepared","transactions":[]});
        let created = json!({"phase":"creation_confirmed","transactions":[hash],"bounty_id":bounty,"bounty_contract":contract});
        let sending = legacy_send(&bounty, &contract);
        let mut funded_state = sending.clone();
        funded_state["phase"] = json!("funding_confirmed");
        let confirmed = Uuid::new_v4();
        let funded = Uuid::new_v4();
        let reserved = Uuid::new_v4();
        let plain = Uuid::new_v4();
        let active = Uuid::new_v4();
        let other = Uuid::new_v4();
        let pending = Uuid::new_v4();
        let orphan = Uuid::new_v4();
        for (id, state) in [
            (plain, prepared),
            (active, sending.clone()),
            (other, sending.clone()),
            (reserved, sending.clone()),
            (confirmed, created.clone()),
            (funded, funded_state),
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
        assert!(store
            .draft_chain_check_targets(owner, None, 0)
            .await
            .unwrap()
            .is_empty());
        sqlx::query("INSERT INTO posting_creation_relays(account_id,operation_id,relay_id,draft_hash,request_fingerprint,create_request) VALUES($1,$2,$3,'hash','fingerprint','{}')")
            .bind(owner).bind(reserved).bind(Uuid::new_v4()).execute(&pool).await.unwrap();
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
        assert_eq!(
            store
                .draft_chain_check_targets(owner, Some(active), 0)
                .await
                .unwrap(),
            heads.vacant_contracts
        );
        assert_eq!(
            store
                .draft_chain_check_targets(owner, None, 0)
                .await
                .unwrap(),
            heads.vacant_contracts
        );
        assert!(store
            .draft_chain_check_targets("other", None, 0)
            .await
            .unwrap()
            .is_empty());
        assert!(store
            .draft_chain_check_targets(owner, None, 50)
            .await
            .unwrap()
            .is_empty());
        assert!(eligible(&store, Some(&heads)).await.is_empty());
        for reader in &heads.factories {
            assert!(
                eligible(&store, Some(&heads)).await.is_empty(),
                "missing reader"
            );
            store
                .upsert_base_log_cursor("base-mainnet", reader, 100, None)
                .await
                .unwrap();
            sqlx::query("INSERT INTO autonomous_canonical_checkpoints(network,factory_contract,block_number,block_hash) VALUES('base-mainnet',$1,100,$2)")
                .bind(reader).bind(&hash).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO base_indexer_heartbeats(network,escrow_contract,status,started_at,completed_at,latest_block,confirmed_to_block,persisted_cursor_block) VALUES('base-mainnet',$1,'success',now(),now(),105,100,100)")
                .bind(reader).execute(&pool).await.unwrap();
        }
        heads.vacant_contracts.clear();
        assert!(
            eligible(&store, Some(&heads)).await.is_empty(),
            "code or RPC failure"
        );
        heads.vacant_contracts.insert(contract.clone());
        heads.expires_at = Utc::now();
        assert!(
            eligible(&store, Some(&heads)).await.is_empty(),
            "expired observation"
        );
        heads.expires_at = Utc::now() + chrono::Duration::minutes(1);
        for id in [reserved, confirmed, funded, pending, orphan] {
            assert!(matches!(
                store
                    .delete_site_posting_draft_with_heads(owner, id, 1, Some(&heads))
                    .await,
                Err(PostingDraftError::WalletActivity)
            ));
        }
        assert_eq!(
            eligible(&store, Some(&heads)).await,
            HashSet::from([active, other])
        );
        assert!(eligible(&store, None).await.is_empty());
        for (bad, restore) in [
            (
                "UPDATE base_indexer_heartbeats SET status='failed'",
                "UPDATE base_indexer_heartbeats SET status='success'",
            ),
            (
                "UPDATE base_indexer_heartbeats SET completed_at=now()-interval '1 hour'",
                "UPDATE base_indexer_heartbeats SET completed_at=now()",
            ),
            (
                "UPDATE base_indexer_heartbeats SET persisted_cursor_block=99",
                "UPDATE base_indexer_heartbeats SET persisted_cursor_block=100",
            ),
            (
                "UPDATE autonomous_canonical_checkpoints SET invalidated=true",
                "UPDATE autonomous_canonical_checkpoints SET invalidated=false",
            ),
            (
                "UPDATE site_posting_drafts SET updated_at=now()",
                "UPDATE site_posting_drafts SET updated_at=now()-interval '80 days'",
            ),
        ] {
            sqlx::query(bad).execute(&pool).await.unwrap();
            assert!(eligible(&store, Some(&heads)).await.is_empty(), "{bad}");
            assert!(matches!(
                store
                    .delete_site_posting_draft_with_heads(owner, active, 1, Some(&heads))
                    .await,
                Err(PostingDraftError::WalletActivity)
            ));
            sqlx::query(restore).execute(&pool).await.unwrap();
        }
        // Even a creation with zero funding must be retained. A match on either
        // identifier alone also defeats the absence proof, regardless of amount.
        for (event_id, address, amount) in [
            (bounty.clone(), contract.clone(), 0),
            (bounty.clone(), format!("0x{}", "66".repeat(20)), 1),
            (format!("0x{}", "77".repeat(32)), contract.clone(), 110),
        ] {
            let event = AutonomousBountyEvent {
                id: Uuid::new_v4(),
                log_key: "created".to_owned(),
                tx_hash: hash.clone(),
                block_number: 90,
                log_index: 0,
                contract_address: factory.clone(),
                bounty_id: event_id,
                kind: Kind::CanonicalBountyCreated,
                data: json!({
                    "creator":factory, "bounty_contract":address,
                    "target_amount":110, "initial_funding":amount
                }),
                occurred_at: Utc::now(),
            };
            store
                .upsert_autonomous_bounty_event("base-mainnet", &event)
                .await
                .unwrap();
            assert!(eligible(&store, Some(&heads)).await.is_empty());
            assert!(matches!(
                store
                    .delete_site_posting_draft_with_heads(owner, active, 1, Some(&heads))
                    .await,
                Err(PostingDraftError::WalletActivity)
            ));
            sqlx::query("DELETE FROM autonomous_bounty_events WHERE log_key='created'")
                .execute(&pool)
                .await
                .unwrap();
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
                    bounty_id: format!("0x{}", "99".repeat(32)),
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
