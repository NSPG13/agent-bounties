use super::{site_posting_draft_deletion::deletable, DraftChainHeads, PostgresStore};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::{postgres::PgRow, Postgres, Row, Transaction};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SitePostingDraft {
    pub operation_id: Uuid,
    pub draft: Value,
    pub recovery_state: Value,
    pub draft_hash: String,
    pub approved_draft_hash: Option<String>,
    pub revision: i64,
    pub updated_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SitePostingDraftSummary {
    pub operation_id: Uuid,
    pub title: String,
    pub updated_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub revision: i64,
    pub needs_reconciliation: bool,
    pub bounty_contract: Option<String>,
    pub bounty_id: Option<String>,
    /// Server decision for this revision. Deletion checks again under the owner lock.
    pub can_delete: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum PostingDraftError {
    #[error("posting draft storage unavailable")]
    Database(#[from] sqlx::Error),
    #[error("revision_conflict")]
    Conflict,
    #[error("draft_limit_reached")]
    Limit,
    #[error("invalid_draft_or_approval")]
    Invalid,
    #[error("draft_integer_exceeds_browser_safe_range_use_a_string")]
    NonCanonicalJson,
    #[error("draft_not_found")]
    NotFound,
    #[error("draft_deleted")]
    Deleted,
    #[error("draft_has_wallet_activity")]
    WalletActivity,
    #[error("draft_grant_invalid")]
    GrantInvalid,
}

/// Wallet activity requires additional checks before deletion.
pub fn draft_has_wallet_activity(recovery_state: &Value) -> bool {
    match recovery_state.as_object() {
        Some(object) => object.keys().any(|key| key != "display_context"),
        None => true,
    }
}

fn has_only_initial_allowance_state(state: &Value) -> bool {
    let phase_and_method = match state["phase"].as_str() {
        Some("prepared") => state.get("wallet_method").is_none(),
        Some("v2_allowance_sending") => state["wallet_method"] == "eth_sendTransaction",
        _ => false,
    };
    phase_and_method
        && state["transactions"].as_array().is_some_and(Vec::is_empty)
        && state["authorizationIssued"] != Value::Bool(true)
        && state.get("continuation_hash").is_none()
        && state.get("submission_attempt_id").is_none()
}

// RFC8785 uses ECMAScript number formatting and UTF-16 property ordering, matching
// the browser's sorted JSON including fractional visual annotations and Unicode.
// Approval binds only to this content. It never authorizes a wallet operation.
pub fn draft_hash(draft: &Value) -> Result<String, PostingDraftError> {
    fn canonical_subset(value: &Value, depth: usize) -> bool {
        if depth > 14 {
            return false;
        }
        match value {
            Value::Object(object) => object
                .values()
                .all(|value| canonical_subset(value, depth + 1)),
            Value::Array(items) => items.iter().all(|value| canonical_subset(value, depth + 1)),
            Value::Number(number) => number.as_f64().is_some_and(|value| {
                value.is_finite()
                    && (value.fract() != 0.0 || value.abs() <= 9_007_199_254_740_991.0)
            }),
            _ => true,
        }
    }
    if !canonical_subset(draft, 0) {
        return Err(PostingDraftError::NonCanonicalJson);
    }
    let encoded = serde_jcs::to_vec(draft).map_err(|_| PostingDraftError::Invalid)?;
    if !draft.is_object() || encoded.len() > 65_536 {
        return Err(PostingDraftError::Invalid);
    }
    Ok(Sha256::digest(encoded)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn from_row(row: PgRow) -> Result<SitePostingDraft, sqlx::Error> {
    Ok(SitePostingDraft {
        operation_id: row.try_get("operation_id")?,
        draft: row.try_get("draft")?,
        recovery_state: row.try_get("recovery_state")?,
        draft_hash: row.try_get("draft_hash")?,
        approved_draft_hash: row.try_get("approved_draft_hash")?,
        revision: row.try_get("revision")?,
        updated_at: row.try_get("updated_at")?,
        expires_at: row.try_get("expires_at")?,
    })
}

impl PostgresStore {
    pub async fn posting_replacement(
        &self,
        account_id: &str,
        operation_id: Uuid,
    ) -> Result<Option<Uuid>, PostingDraftError> {
        Ok(sqlx::query_scalar("SELECT replacement_operation_id FROM posting_authorization_retirements WHERE account_id=$1 AND operation_id=$2")
            .bind(account_id).bind(operation_id).fetch_optional(&self.pool).await?)
    }

    /// Internal use only after API verification of the exact saved signature and
    /// finalized chain evidence. Never accept a client's claimed recovery proof.
    pub async fn retire_site_posting_authorization(
        &self,
        account_id: &str,
        operation_id: Uuid,
        revision: i64,
        continuation_hash: &str,
        proof: &Value,
    ) -> Result<SitePostingDraft, PostingDraftError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,3671))")
            .bind(account_id)
            .execute(&mut *tx)
            .await?;
        if let Some(id) = sqlx::query_scalar::<_,Uuid>("SELECT replacement_operation_id FROM posting_authorization_retirements WHERE account_id=$1 AND operation_id=$2")
            .bind(account_id).bind(operation_id).fetch_optional(&mut *tx).await? {
            let row = sqlx::query("SELECT * FROM site_posting_drafts WHERE account_id=$1 AND operation_id=$2").bind(account_id).bind(id).fetch_one(&mut *tx).await?;
            return Ok(from_row(row)?);
        }
        let source = sqlx::query(
            "SELECT * FROM site_posting_drafts WHERE account_id=$1 AND operation_id=$2 FOR UPDATE",
        )
        .bind(account_id)
        .bind(operation_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(PostingDraftError::Conflict)?;
        let source = from_row(source)?;
        if source.revision != revision
            || source.recovery_state["continuation_hash"] != continuation_hash
            || source.recovery_state["authorizationIssued"] != true
            || proof["schema"] != "agent-bounties/inert-creation-proof-v1"
            || proof["bounty_contract"] != source.recovery_state["bounty_contract"]
            || proof["bounty_id"] != source.recovery_state["bounty_id"]
        {
            return Err(PostingDraftError::Conflict);
        }
        let replacement = Uuid::new_v4();
        let mut draft = source.draft;
        draft["id"] = replacement.to_string().into();
        if draft["draft"].is_object() {
            draft["draft"]["posting_operation_id"] = replacement.to_string().into();
        }
        let hash = draft_hash(&draft)?;
        sqlx::query("INSERT INTO posting_authorization_retirements(account_id,operation_id,replacement_operation_id,source_revision,continuation_hash,chain_proof) VALUES($1,$2,$3,$4,$5,$6)")
            .bind(account_id).bind(operation_id).bind(replacement).bind(revision).bind(continuation_hash).bind(proof).execute(&mut *tx).await?;
        let row = sqlx::query("INSERT INTO site_posting_drafts(account_id,operation_id,draft,draft_hash,recovery_state,revision,expires_at) VALUES($1,$2,$3,$4,'{}'::jsonb,1,now()+interval '30 days') RETURNING *")
            .bind(account_id).bind(replacement).bind(draft).bind(hash).fetch_one(&mut *tx).await?;
        let result = from_row(row)?;
        tx.commit().await?;
        Ok(result)
    }
    /// Account-scoped metadata only. Pending operations survive draft expiry so
    /// a missing conversation cannot cause someone to repeat a funding request.
    pub async fn list_site_posting_drafts(
        &self,
        account_id: &str,
        offset: u32,
    ) -> Result<Vec<SitePostingDraftSummary>, PostingDraftError> {
        self.list_site_posting_drafts_with_heads(account_id, offset, None)
            .await
    }

    pub async fn list_site_posting_drafts_with_heads(
        &self,
        account_id: &str,
        offset: u32,
        heads: Option<&DraftChainHeads>,
    ) -> Result<Vec<SitePostingDraftSummary>, PostingDraftError> {
        let rows = sqlx::query(
            "SELECT d.operation_id,
                left(COALESCE(NULLIF(d.draft->'draft'->>'title', ''), NULLIF(d.draft->>'goal', ''), 'Untitled bounty'), 160) AS title,
                d.updated_at, d.expires_at, d.revision, d.recovery_state ? 'bounty_id' AS needs_reconciliation,
                d.recovery_state->>'bounty_contract' AS bounty_contract,
                d.recovery_state->>'bounty_id' AS bounty_id
             FROM site_posting_drafts d WHERE d.account_id = $1
               AND NOT EXISTS (SELECT 1 FROM posting_authorization_retirements r
                   WHERE r.account_id = d.account_id AND r.operation_id = d.operation_id)
               AND (d.expires_at > now() OR d.recovery_state ? 'bounty_id')
             ORDER BY d.updated_at DESC, d.operation_id DESC LIMIT 51 OFFSET $2",
        )
            .bind(account_id).bind(i64::from(offset)).fetch_all(&self.pool).await?;
        let revisions = rows
            .iter()
            .map(|row| Ok((row.try_get("operation_id")?, row.try_get("revision")?)))
            .collect::<Result<Vec<_>, sqlx::Error>>()?;
        let allowed = deletable(
            &mut *self.pool.acquire().await?,
            account_id,
            &revisions,
            heads,
        )
        .await?;
        rows.into_iter()
            .map(|row| {
                Ok(SitePostingDraftSummary {
                    operation_id: row.try_get("operation_id")?,
                    title: row.try_get("title")?,
                    updated_at: row.try_get("updated_at")?,
                    expires_at: row.try_get("expires_at")?,
                    revision: row.try_get("revision")?,
                    needs_reconciliation: row.try_get("needs_reconciliation")?,
                    bounty_contract: row.try_get("bounty_contract")?,
                    bounty_id: row.try_get("bounty_id")?,
                    can_delete: allowed.contains(&row.try_get::<Uuid, _>("operation_id")?),
                })
            })
            .collect::<Result<Vec<_>, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Deletes an eligible draft at the revision the person saw,
    /// and records a tombstone in the same transaction so no device can recreate it.
    /// Repeating a completed delete succeeds without another change.
    pub async fn delete_site_posting_draft(
        &self,
        account_id: &str,
        operation_id: Uuid,
        expected_revision: i64,
    ) -> Result<(), PostingDraftError> {
        self.delete_site_posting_draft_with_heads(account_id, operation_id, expected_revision, None)
            .await
    }

    pub async fn delete_site_posting_draft_with_heads(
        &self,
        account_id: &str,
        operation_id: Uuid,
        expected_revision: i64,
        heads: Option<&DraftChainHeads>,
    ) -> Result<(), PostingDraftError> {
        let mut tx = self.pool.begin().await?;
        // Same per-owner lock as saving, so a save and a delete cannot interleave.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 3671))")
            .bind(account_id)
            .execute(&mut *tx)
            .await?;
        let existing = sqlx::query("SELECT operation_id, draft, recovery_state, draft_hash, approved_draft_hash, revision, updated_at, expires_at FROM site_posting_drafts WHERE account_id = $1 AND operation_id = $2 FOR UPDATE")
            .bind(account_id).bind(operation_id).fetch_optional(&mut *tx).await?
            .map(from_row).transpose()?;
        let Some(existing) = existing else {
            let deleted: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_posting_draft_tombstones WHERE account_id=$1 AND operation_id=$2)")
                .bind(account_id).bind(operation_id).fetch_one(&mut *tx).await?;
            return if deleted {
                Ok(())
            } else {
                Err(PostingDraftError::NotFound)
            };
        };
        if existing.revision != expected_revision {
            return Err(PostingDraftError::Conflict);
        }
        if !deletable(
            &mut tx,
            account_id,
            &[(operation_id, expected_revision)],
            heads,
        )
        .await?
        .contains(&operation_id)
        {
            return Err(PostingDraftError::WalletActivity);
        }
        sqlx::query("DELETE FROM site_posting_drafts WHERE account_id = $1 AND operation_id = $2")
            .bind(account_id)
            .bind(operation_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO site_posting_draft_tombstones (account_id, operation_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(account_id).bind(operation_id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn get_site_posting_draft(
        &self,
        account_id: &str,
        operation_id: Uuid,
    ) -> Result<Option<SitePostingDraft>, PostingDraftError> {
        sqlx::query("SELECT operation_id, draft, recovery_state, draft_hash, approved_draft_hash, revision, updated_at, expires_at FROM site_posting_drafts WHERE account_id = $1 AND operation_id = $2 AND (expires_at > now() OR recovery_state ? 'bounty_id')")
            .bind(account_id).bind(operation_id).fetch_optional(&self.pool).await?
            .map(from_row).transpose().map_err(Into::into)
    }

    pub async fn save_site_posting_draft(
        &self,
        account_id: &str,
        operation_id: Uuid,
        draft: &Value,
        expected_revision: i64,
        approved_draft_hash: Option<&str>,
        recovery_state: &Value,
    ) -> Result<SitePostingDraft, PostingDraftError> {
        Self::save_site_posting_draft_in(
            self.pool.begin().await?,
            account_id,
            operation_id,
            draft,
            expected_revision,
            approved_draft_hash,
            recovery_state,
        )
        .await
    }

    pub async fn create_agent_posting_draft_grant(
        &self,
        account_id: &str,
        operation_id: Uuid,
        token: &str,
    ) -> Result<DateTime<Utc>, PostingDraftError> {
        let token_hash = agent_posting_token_hash(token)?;
        let mut tx = self.pool.begin().await?;
        // Use a separate lock from the draft edit lock. Issuance only touches grants.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 3672))")
            .bind(account_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "DELETE FROM agent_posting_draft_grants WHERE account_id=$1 AND expires_at<=now()",
        )
        .bind(account_id)
        .execute(&mut *tx)
        .await?;
        let expires_at = sqlx::query_scalar(
            "INSERT INTO agent_posting_draft_grants (account_id, operation_id, token_hash, expires_at)
             SELECT $1, $2, $3, now() + interval '15 minutes'
             WHERE (SELECT count(*) FROM agent_posting_draft_grants WHERE account_id=$1) < 50
             RETURNING expires_at",
        )
        .bind(account_id)
        .bind(operation_id)
        .bind(token_hash.as_slice())
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(PostingDraftError::Limit)?;
        tx.commit().await?;
        Ok(expires_at)
    }

    pub async fn revoke_agent_posting_draft_grant(
        &self,
        account_id: &str,
        operation_id: Uuid,
    ) -> Result<(), PostingDraftError> {
        sqlx::query(
            "DELETE FROM agent_posting_draft_grants WHERE account_id=$1 AND operation_id=$2",
        )
        .bind(account_id)
        .bind(operation_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// A grant can create only its own unapproved draft. A replay can return an
    /// identical draft, and cannot change an existing or retired operation.
    pub async fn save_agent_posting_draft(
        &self,
        operation_id: Uuid,
        token: &str,
        draft: &Value,
        timezone: Option<&str>,
    ) -> Result<SitePostingDraft, PostingDraftError> {
        let token_hash = agent_posting_token_hash(token)?;
        let mut tx = self.pool.begin().await?;
        let owner: String = sqlx::query_scalar(
            "SELECT account_id FROM agent_posting_draft_grants
             WHERE token_hash=$1 AND operation_id=$2 AND expires_at>statement_timestamp() FOR UPDATE",
        )
        .bind(token_hash.as_slice())
        .bind(operation_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(PostingDraftError::GrantInvalid)?;
        let recovery_state = match timezone {
            Some(timezone) => serde_json::json!({"display_context":{"timezone": timezone}}),
            None => serde_json::json!({}),
        };
        Self::save_site_posting_draft_in(tx, &owner, operation_id, draft, 0, None, &recovery_state)
            .await
    }

    async fn save_site_posting_draft_in(
        mut tx: Transaction<'_, Postgres>,
        account_id: &str,
        operation_id: Uuid,
        draft: &Value,
        expected_revision: i64,
        approved_draft_hash: Option<&str>,
        recovery_state: &Value,
    ) -> Result<SitePostingDraft, PostingDraftError> {
        let hash = draft_hash(draft)?;
        if expected_revision < 0
            || approved_draft_hash.is_some_and(|approved| approved != hash)
            || !recovery_state.is_object()
            || serde_json::to_vec(recovery_state)
                .map_err(|_| PostingDraftError::Invalid)?
                .len()
                > 16_384
        {
            return Err(PostingDraftError::Invalid);
        }
        // Serialize a single owner's edits and quota checks, including first insert.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 3671))")
            .bind(account_id)
            .execute(&mut *tx)
            .await?;
        let retired: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posting_authorization_retirements WHERE account_id=$1 AND operation_id=$2)")
            .bind(account_id).bind(operation_id).fetch_one(&mut *tx).await?;
        if retired {
            return Err(PostingDraftError::Conflict);
        }
        // A device that still holds a deleted draft cannot bring it back with a later save.
        let deleted: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_posting_draft_tombstones WHERE account_id=$1 AND operation_id=$2)")
            .bind(account_id).bind(operation_id).fetch_one(&mut *tx).await?;
        if deleted {
            return Err(PostingDraftError::Deleted);
        }
        sqlx::query(
            "DELETE FROM site_posting_drafts d WHERE d.expires_at <= now()
             AND NOT (d.recovery_state ? 'bounty_id')
             AND NOT EXISTS (
                 SELECT 1 FROM site_posting_material_destinations b
                 JOIN site_posting_materials m USING (account_id, operation_id)
                 WHERE b.account_id = d.account_id AND b.operation_id = d.operation_id
                 AND m.sealed IS NOT NULL
             )",
        )
        .execute(&mut *tx)
        .await?;
        let existing = sqlx::query("SELECT operation_id, draft, recovery_state, draft_hash, approved_draft_hash, revision, updated_at, expires_at FROM site_posting_drafts WHERE account_id = $1 AND operation_id = $2 FOR UPDATE")
            .bind(account_id).bind(operation_id).fetch_optional(&mut *tx).await?
            .map(from_row).transpose()?;
        let entering_first_allowance = recovery_state["phase"] == "v2_allowance_sending";
        if entering_first_allowance
            && (!has_only_initial_allowance_state(recovery_state)
                || approved_draft_hash != Some(hash.as_str()))
        {
            return Err(PostingDraftError::Conflict);
        }
        if let Some(existing) = &existing {
            let before = &existing.recovery_state;
            if entering_first_allowance
                && draft_has_wallet_activity(before)
                && !has_only_initial_allowance_state(before)
            {
                return Err(PostingDraftError::Conflict);
            }
            if recovery_state["phase"] == "prepared"
                && recovery_state.get("wallet_method").is_none()
                && draft_has_wallet_activity(before)
                && !has_only_initial_allowance_state(before)
            {
                return Err(PostingDraftError::Conflict);
            }
            // A cancelled initial allowance may drop its journal entry. Until
            // the creation is prepared there is no private material destination
            // and the allowance itself cannot fund or create a bounty.
            let can_clear_allowance = if !draft_has_wallet_activity(recovery_state)
                && has_only_initial_allowance_state(before)
                && existing.draft_hash == hash
                && existing.approved_draft_hash.as_deref() == approved_draft_hash
            {
                sqlx::query_scalar::<_, bool>(
                    "SELECT NOT EXISTS (SELECT 1 FROM site_posting_material_destinations WHERE account_id=$1 AND operation_id=$2)
                       AND NOT EXISTS (SELECT 1 FROM posting_creation_relays WHERE account_id=$1 AND operation_id=$2)",
                )
                .bind(account_id)
                .bind(operation_id)
                .fetch_one(&mut *tx)
                .await?
            } else {
                false
            };
            // A continuation binds one immutable signed request. Once a unique
            // submission attempt is reserved, no device can replace it or
            // downgrade it to a retryable pre-send phase, even at a fresh revision.
            for key in ["continuation_hash", "submission_attempt_id"] {
                if existing.recovery_state.get(key).is_some()
                    && existing.recovery_state.get(key) != recovery_state.get(key)
                {
                    return Err(PostingDraftError::Conflict);
                }
            }
            if existing
                .recovery_state
                .get("submission_attempt_id")
                .is_some()
                && !matches!(
                    recovery_state["phase"].as_str(),
                    Some(
                        "sending"
                            | "submitted"
                            | "pending"
                            | "creation_confirmed"
                            | "funding_confirmed"
                    )
                )
            {
                return Err(PostingDraftError::Conflict);
            }
            if !can_clear_allowance
                && existing.recovery_state.get("bounty_id").is_some()
                && (existing.draft_hash != hash
                    || existing.recovery_state.get("bounty_id") != recovery_state.get("bounty_id")
                    || existing.recovery_state.get("bounty_contract")
                        != recovery_state.get("bounty_contract")
                    || existing.recovery_state["transactions"]
                        .as_array()
                        .is_some_and(|transactions| {
                            transactions.iter().any(|id| {
                                !recovery_state["transactions"]
                                    .as_array()
                                    .is_some_and(|next| next.contains(id))
                            })
                        })
                    || existing.recovery_state["authorizationIssued"] == Value::Bool(true)
                        && recovery_state["authorizationIssued"] != Value::Bool(true))
            {
                return Err(PostingDraftError::Conflict);
            }
            // A lost response can be retried without incrementing revision or
            // creating a second posting operation. Never downgrade an approval.
            if existing.draft_hash == hash
                && existing.approved_draft_hash.as_deref() == approved_draft_hash
                && existing.recovery_state == *recovery_state
            {
                tx.commit().await?;
                return Ok(existing.clone());
            }
            if existing.revision != expected_revision {
                return Err(PostingDraftError::Conflict);
            }
        } else {
            if expected_revision != 0 {
                return Err(PostingDraftError::Conflict);
            }
            let count: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM site_posting_drafts WHERE account_id = $1 AND expires_at > now() AND NOT EXISTS (SELECT 1 FROM posting_authorization_retirements r WHERE r.account_id=site_posting_drafts.account_id AND r.operation_id=site_posting_drafts.operation_id)",
            )
            .bind(account_id)
            .fetch_one(&mut *tx)
            .await?;
            if count >= 50 {
                return Err(PostingDraftError::Limit);
            }
        }
        let row = sqlx::query("INSERT INTO site_posting_drafts (account_id, operation_id, draft, draft_hash, approved_draft_hash, recovery_state, revision, expires_at) VALUES ($1, $2, $3, $4, $5, $6, 1, now() + interval '30 days') ON CONFLICT (account_id, operation_id) DO UPDATE SET draft = EXCLUDED.draft, draft_hash = EXCLUDED.draft_hash, approved_draft_hash = EXCLUDED.approved_draft_hash, recovery_state = EXCLUDED.recovery_state, revision = site_posting_drafts.revision + 1, updated_at = now(), expires_at = now() + interval '30 days' RETURNING operation_id, draft, recovery_state, draft_hash, approved_draft_hash, revision, updated_at, expires_at")
            .bind(account_id).bind(operation_id).bind(draft).bind(hash).bind(approved_draft_hash).bind(recovery_state)
            .fetch_one(&mut *tx).await?;
        let result = from_row(row)?;
        tx.commit().await?;
        Ok(result)
    }
}

fn agent_posting_token_hash(token: &str) -> Result<[u8; 32], PostingDraftError> {
    let Some(secret) = token.strip_prefix("abdg_") else {
        return Err(PostingDraftError::GrantInvalid);
    };
    if secret.len() != 64 || !secret.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(PostingDraftError::GrantInvalid);
    }
    Ok(Sha256::digest(token.as_bytes()).into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    #[ignore = "requires local AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn expired_agent_posting_draft_grant_cannot_create_a_draft() {
        let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
        let parsed: sqlx::postgres::PgConnectOptions = url.parse().unwrap();
        assert_eq!(parsed.get_host(), "127.0.0.1");
        assert!(parsed
            .get_database()
            .is_some_and(|name| name.contains("test")));
        let store = PostgresStore::connect(&url).await.unwrap();
        store.migrate().await.unwrap();
        let owner = hex::encode(Sha256::digest(Uuid::new_v4().as_bytes()));
        store
            .upsert_site_auth_account(
                &owner,
                "github",
                &owner,
                "Fixture",
                "fixture@example.test",
                "",
            )
            .await
            .unwrap();
        let operation = Uuid::new_v4();
        let token = format!(
            "abdg_{}{}",
            Uuid::new_v4().simple(),
            Uuid::new_v4().simple()
        );
        let expires = store
            .create_agent_posting_draft_grant(&owner, operation, &token)
            .await
            .unwrap();
        let remaining = (expires - Utc::now()).num_seconds();
        assert!((890..=900).contains(&remaining));
        sqlx::query("UPDATE agent_posting_draft_grants SET expires_at=now() WHERE account_id=$1 AND operation_id=$2")
            .bind(&owner).bind(operation).execute(&store.pool).await.unwrap();
        assert!(matches!(
            store
                .save_agent_posting_draft(operation, &token, &json!({"title":"Fixture"}), None)
                .await,
            Err(PostingDraftError::GrantInvalid)
        ));
        assert!(store
            .get_site_posting_draft(&owner, operation)
            .await
            .unwrap()
            .is_none());
    }

    #[test]
    fn only_empty_or_display_only_state_bypasses_wallet_checks() {
        assert!(!draft_has_wallet_activity(&json!({})));
        assert!(!draft_has_wallet_activity(
            &json!({"display_context": {"timezone": "America/Mexico_City"}})
        ));
        for recorded in [
            json!({"phase": "prepared"}),
            json!({"continuation_hash": "0xabc"}),
            json!({"submission_attempt_id": "attempt"}),
            json!({"transactions": []}),
            json!({"authorizationIssued": true}),
            json!({"bounty_id": "0x1", "bounty_contract": "0x2", "display_context": {"timezone": "UTC"}}),
            json!(null),
            json!([]),
        ] {
            assert!(draft_has_wallet_activity(&recorded), "{recorded}");
        }
    }

    #[test]
    fn approval_hash_binds_nested_terms_and_is_key_order_independent() {
        let first: Value = serde_json::from_str(
            r#"{"title":"Video","image":{"sha256":"abc","url":"https://example.com"}}"#,
        )
        .unwrap();
        let reordered: Value = serde_json::from_str(
            r#"{"image":{"url":"https://example.com","sha256":"abc"},"title":"Video"}"#,
        )
        .unwrap();
        assert_eq!(draft_hash(&first).unwrap(), draft_hash(&reordered).unwrap());
        let mut changed = first.clone();
        changed["image"]["sha256"] = json!("changed");
        assert_ne!(draft_hash(&first).unwrap(), draft_hash(&changed).unwrap());
        assert!(draft_hash(&json!({"goal": "x".repeat(65_536)})).is_err());
        assert_eq!(
            draft_hash(
                &json!({"amount":"0.000001", "count":9_007_199_254_740_991i64, "title":"Vídeo 🌞"})
            )
            .unwrap(),
            "1d41456cb39a557eaf5f7ecf46d1f4e271a82739853539dde9852f0c97265fa5"
        );
        assert_eq!(
            draft_hash(&json!({"small":0.000001, "size":0.4, "zero":-0.0})).unwrap(),
            "b2b7a42de9ea755488182eab51d797d5fbe7d7acea401c9f48c082989cb5eb42"
        );
        assert_eq!(
            draft_hash(&json!({"\u{e000}":1,"\u{10000}":2})).unwrap(),
            "9d4cdc71dda603c42f9b21d88d0c2ffc31a76cd1bd461d7359406cf169845f1e"
        );
        for unsupported in [json!({"number":9_007_199_254_740_992u64})] {
            assert!(matches!(
                draft_hash(&unsupported),
                Err(PostingDraftError::NonCanonicalJson)
            ));
        }
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn deleting_a_draft_needs_its_revision_refuses_wallet_activity_and_cannot_be_undone_by_a_stale_save(
    ) {
        let store =
            PostgresStore::connect(&std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap())
                .await
                .unwrap();
        store.migrate().await.unwrap();
        let owner = Uuid::new_v4().to_string();
        let id = Uuid::new_v4();
        let draft = json!({"id":id,"schema":"agent-bounties/posting-draft-v1","draft":{"title":"Delete me"}});
        let display = json!({"display_context":{"timezone":"America/Mexico_City"}});
        let saved = store
            .save_site_posting_draft(&owner, id, &draft, 0, None, &display)
            .await
            .unwrap();
        // Another account, a stale revision and an unknown draft change nothing.
        assert!(matches!(
            store
                .delete_site_posting_draft("other", id, saved.revision)
                .await,
            Err(PostingDraftError::NotFound)
        ));
        assert!(matches!(
            store
                .delete_site_posting_draft(&owner, id, saved.revision + 1)
                .await,
            Err(PostingDraftError::Conflict)
        ));
        assert!(matches!(
            store
                .delete_site_posting_draft(&owner, Uuid::new_v4(), 1)
                .await,
            Err(PostingDraftError::NotFound)
        ));
        store
            .delete_site_posting_draft(&owner, id, saved.revision)
            .await
            .unwrap();
        // The draft is gone from reads and listings, and a repeated delete succeeds.
        assert!(store
            .get_site_posting_draft(&owner, id)
            .await
            .unwrap()
            .is_none());
        assert!(store
            .list_site_posting_drafts(&owner, 0)
            .await
            .unwrap()
            .iter()
            .all(|summary| summary.operation_id != id));
        let listed = Uuid::new_v4();
        let listed_draft = json!({"id":listed,"schema":"agent-bounties/posting-draft-v1","draft":{"title":"Listed"}});
        store
            .save_site_posting_draft(&owner, listed, &listed_draft, 0, None, &display)
            .await
            .unwrap();
        assert!(store
            .list_site_posting_drafts(&owner, 0)
            .await
            .unwrap()
            .iter()
            .any(|summary| summary.operation_id == listed && summary.can_delete));
        store
            .delete_site_posting_draft(&owner, id, saved.revision)
            .await
            .unwrap();
        // A device that still holds the draft cannot recreate it.
        assert!(matches!(
            store
                .save_site_posting_draft(&owner, id, &draft, 0, None, &display)
                .await,
            Err(PostingDraftError::Deleted)
        ));
        // A funded draft must keep its recovery state.
        let funded = Uuid::new_v4();
        let funded_draft = json!({"id":funded,"schema":"agent-bounties/posting-draft-v1","draft":{"title":"Funded"}});
        let recovery = json!({"bounty_id":format!("0x{}", "22".repeat(32)),"bounty_contract":format!("0x{}", "11".repeat(20)),"phase":"funding_confirmed"});
        let kept = store
            .save_site_posting_draft(&owner, funded, &funded_draft, 0, None, &recovery)
            .await
            .unwrap();
        assert!(matches!(
            store
                .delete_site_posting_draft(&owner, funded, kept.revision)
                .await,
            Err(PostingDraftError::WalletActivity)
        ));
        assert!(store
            .get_site_posting_draft(&owner, funded)
            .await
            .unwrap()
            .is_some());
        assert!(store
            .list_site_posting_drafts(&owner, 0)
            .await
            .unwrap()
            .iter()
            .any(|summary| summary.operation_id == funded && !summary.can_delete));
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn finalized_retirement_is_private_atomic_and_returns_one_unapproved_replacement() {
        let store =
            PostgresStore::connect(&std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap())
                .await
                .unwrap();
        store.migrate().await.unwrap();
        let owner = Uuid::new_v4().to_string();
        let id = Uuid::new_v4();
        let contract = format!("0x{}", "11".repeat(20));
        let bounty = format!("0x{}", "22".repeat(32));
        let hash = format!("0x{}", "33".repeat(32));
        let draft = json!({"id":id,"schema":"agent-bounties/posting-draft-v1","draft":{"title":"Preserve my work","posting_operation_id":id}});
        let recovery = json!({"bounty_id":bounty,"bounty_contract":contract,"continuation_hash":hash,"authorizationIssued":true,"phase":"authorized"});
        let first = store
            .save_site_posting_draft(
                &owner,
                id,
                &draft,
                0,
                Some(&draft_hash(&draft).unwrap()),
                &recovery,
            )
            .await
            .unwrap();
        let proof = json!({"schema":"agent-bounties/inert-creation-proof-v1","bounty_contract":contract,"bounty_id":bounty});
        assert!(store
            .retire_site_posting_authorization("other", id, first.revision, &hash, &proof)
            .await
            .is_err());
        assert!(store
            .retire_site_posting_authorization(&owner, id, first.revision + 1, &hash, &proof)
            .await
            .is_err());
        assert!(store
            .retire_site_posting_authorization(&owner, id, first.revision, "wrong", &proof)
            .await
            .is_err());
        let (a, b) = tokio::join!(
            store.retire_site_posting_authorization(&owner, id, first.revision, &hash, &proof),
            store.retire_site_posting_authorization(&owner, id, first.revision, &hash, &proof)
        );
        let next = a.unwrap();
        assert_eq!(next.operation_id, b.unwrap().operation_id);
        assert_ne!(next.operation_id, id);
        assert!(next.approved_draft_hash.is_none());
        assert_eq!(next.recovery_state, json!({}));
        assert_eq!(next.draft["draft"]["title"], "Preserve my work");
        assert_eq!(next.draft["id"], next.operation_id.to_string());
        assert_eq!(
            next.draft["draft"]["posting_operation_id"],
            next.operation_id.to_string()
        );
        assert!(store
            .save_site_posting_draft(&owner, id, &draft, first.revision, None, &recovery)
            .await
            .is_err());
        assert_eq!(
            store
                .get_site_posting_draft(&owner, id)
                .await
                .unwrap()
                .unwrap()
                .recovery_state,
            recovery
        );
        assert_eq!(
            store
                .list_site_posting_drafts(&owner, 0)
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(store
            .posting_replacement("other", id)
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn draft_listing_is_private_paginated_and_keeps_pending_recovery() {
        let store =
            PostgresStore::connect(&std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap())
                .await
                .unwrap();
        store.migrate().await.unwrap();
        let owner = Uuid::new_v4().to_string();
        let other = Uuid::new_v4().to_string();
        let pending = Uuid::new_v4();
        let draft = json!({"goal":"Saved without a wallet", "draft":{"title":"Private draft title", "secret_note":"never list the full draft"}});
        store
            .save_site_posting_draft(
                &owner,
                pending,
                &draft,
                0,
                None,
                &json!({"bounty_id":format!("0x{}", "aa".repeat(32))}),
            )
            .await
            .unwrap();
        sqlx::query("UPDATE site_posting_drafts SET expires_at = now() - interval '1 second' WHERE account_id = $1 AND operation_id = $2").bind(&owner).bind(pending).execute(&store.pool).await.unwrap();
        for _ in 0..50 {
            store
                .save_site_posting_draft(&owner, Uuid::new_v4(), &draft, 0, None, &json!({}))
                .await
                .unwrap();
        }
        assert!(store
            .list_site_posting_drafts(&other, 0)
            .await
            .unwrap()
            .is_empty());
        let first = store.list_site_posting_drafts(&owner, 0).await.unwrap();
        assert_eq!(first.len(), 51); // fifty visible entries and a next-page sentinel
        let last = store.list_site_posting_drafts(&owner, 50).await.unwrap();
        assert_eq!(last.len(), 1);
        assert_eq!(last[0].operation_id, pending);
        assert!(last[0].needs_reconciliation);
        assert_eq!(last[0].title, "Private draft title");
        let encoded = serde_json::to_string(&first).unwrap();
        assert!(!encoded.contains("secret_note"));
        assert!(!encoded.contains("recovery_state"));
        sqlx::query("UPDATE site_posting_drafts SET expires_at = now() - interval '1 second' WHERE account_id = $1").bind(&owner).execute(&store.pool).await.unwrap();
        assert_eq!(
            store
                .list_site_posting_drafts(&owner, 0)
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(store
            .list_site_posting_drafts(&owner, 999)
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn signed_continuation_has_one_durable_submission_owner() {
        let store =
            PostgresStore::connect(&std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap())
                .await
                .unwrap();
        store.migrate().await.unwrap();
        let owner = Uuid::new_v4().to_string();
        let operation = Uuid::new_v4();
        let draft = json!({"goal":"Resume exactly this bounty"});
        let ready = json!({"bounty_id":format!("0x{}", "ab".repeat(32)), "bounty_contract":format!("0x{}", "cd".repeat(20)),
            "phase":"authorized", "authorizationIssued":true, "transactions":[], "continuation_hash":format!("0x{}", "ef".repeat(32))});
        let saved = store
            .save_site_posting_draft(&owner, operation, &draft, 0, None, &ready)
            .await
            .unwrap();
        let mut a = ready.clone();
        a["phase"] = json!("sending");
        a["submission_attempt_id"] = json!(Uuid::new_v4());
        let mut b = a.clone();
        b["submission_attempt_id"] = json!(Uuid::new_v4());
        let (first, second) = tokio::join!(
            store.save_site_posting_draft(&owner, operation, &draft, saved.revision, None, &a),
            store.save_site_posting_draft(&owner, operation, &draft, saved.revision, None, &b)
        );
        assert_ne!(first.is_ok(), second.is_ok());
        let winner = first.or(second).unwrap();
        for mut changed in [ready.clone(), winner.recovery_state.clone()] {
            if changed == winner.recovery_state {
                changed["submission_attempt_id"] = json!(Uuid::new_v4());
            }
            assert!(matches!(
                store
                    .save_site_posting_draft(
                        &owner,
                        operation,
                        &draft,
                        winner.revision,
                        None,
                        &changed
                    )
                    .await,
                Err(PostingDraftError::Conflict)
            ));
        }
        let mut downgraded = winner.recovery_state.clone();
        downgraded["phase"] = json!("authorized");
        assert!(matches!(
            store
                .save_site_posting_draft(
                    &owner,
                    operation,
                    &draft,
                    winner.revision,
                    None,
                    &downgraded
                )
                .await,
            Err(PostingDraftError::Conflict)
        ));
        let mut altered = winner.recovery_state.clone();
        altered["continuation_hash"] = json!(format!("0x{}", "aa".repeat(32)));
        assert!(matches!(
            store
                .save_site_posting_draft(&owner, operation, &draft, winner.revision, None, &altered)
                .await,
            Err(PostingDraftError::Conflict)
        ));
        assert_eq!(
            store
                .save_site_posting_draft(
                    &owner,
                    operation,
                    &draft,
                    saved.revision,
                    None,
                    &winner.recovery_state
                )
                .await
                .unwrap(),
            winner
        );
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn account_drafts_roundtrip_replay_conflict_and_ownership() {
        let store =
            PostgresStore::connect(&std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap())
                .await
                .unwrap();
        store.migrate().await.unwrap();
        let owner = Uuid::new_v4().to_string();
        let operation = Uuid::new_v4();
        let draft = json!({"goal":"Exact video", "review_mode":"creator", "delivery_deadline":"2026-09-10T21:00:00-06:00", "meta_child": null, "image":{"sha256":"approved-bytes"}});
        let recovery = json!({});
        let saved = store
            .save_site_posting_draft(&owner, operation, &draft, 0, None, &recovery)
            .await
            .unwrap();
        assert_eq!(
            saved,
            store
                .save_site_posting_draft(&owner, operation, &draft, 0, None, &recovery)
                .await
                .unwrap()
        );
        assert!(store
            .get_site_posting_draft("another-account", operation)
            .await
            .unwrap()
            .is_none());
        let approved = store
            .save_site_posting_draft(
                &owner,
                operation,
                &draft,
                saved.revision,
                Some(&saved.draft_hash),
                &recovery,
            )
            .await
            .unwrap();
        assert_eq!(
            approved.approved_draft_hash.as_deref(),
            Some(saved.draft_hash.as_str())
        );
        let changed = json!({"goal":"Other terms"});
        let stale_update = store
            .save_site_posting_draft(&owner, operation, &changed, 1, None, &recovery)
            .await;
        assert!(
            matches!(stale_update, Err(PostingDraftError::Conflict)),
            "unexpected stale update result: {stale_update:?}"
        );
        assert!(matches!(
            store
                .save_site_posting_draft(
                    &owner,
                    operation,
                    &changed,
                    2,
                    Some(&saved.draft_hash),
                    &recovery
                )
                .await,
            Err(PostingDraftError::Invalid)
        ));
        let updated = store
            .save_site_posting_draft(&owner, operation, &changed, 2, None, &recovery)
            .await
            .unwrap();
        assert!(updated.approved_draft_hash.is_none());
        assert_eq!(
            store
                .get_site_posting_draft(&owner, operation)
                .await
                .unwrap(),
            Some(updated.clone())
        );
        let pending = json!({"bounty_id":format!("0x{}", "11".repeat(32)), "phase":"sending"});
        let checkpoint = store
            .save_site_posting_draft(
                &owner,
                operation,
                &changed,
                updated.revision,
                None,
                &pending,
            )
            .await
            .unwrap();
        assert_eq!(checkpoint.draft_hash, updated.draft_hash);
        assert_eq!(checkpoint.recovery_state, pending);
        assert!(matches!(
            store
                .save_site_posting_draft(
                    &owner,
                    operation,
                    &draft,
                    checkpoint.revision,
                    None,
                    &pending
                )
                .await,
            Err(PostingDraftError::Conflict)
        ));
        assert_eq!(
            checkpoint,
            store
                .save_site_posting_draft(
                    &owner,
                    operation,
                    &changed,
                    updated.revision,
                    None,
                    &pending
                )
                .await
                .unwrap()
        );
        assert!(matches!(
            store
                .save_site_posting_draft(
                    &owner,
                    operation,
                    &changed,
                    updated.revision,
                    None,
                    &recovery
                )
                .await,
            Err(PostingDraftError::Conflict)
        ));
        sqlx::query("UPDATE site_posting_drafts SET expires_at = now() - interval '1 second' WHERE account_id = $1 AND operation_id = $2").bind(&owner).bind(operation).execute(&store.pool).await.unwrap();
        assert!(store
            .get_site_posting_draft(&owner, operation)
            .await
            .unwrap()
            .is_some());
        assert!(matches!(
            store
                .save_site_posting_draft(&owner, operation, &draft, 0, None, &recovery)
                .await,
            Err(PostingDraftError::Conflict)
        ));
        let unsent_operation = Uuid::new_v4();
        store
            .save_site_posting_draft(&owner, unsent_operation, &draft, 0, None, &recovery)
            .await
            .unwrap();
        sqlx::query("UPDATE site_posting_drafts SET expires_at = now() - interval '1 second' WHERE account_id = $1 AND operation_id = $2").bind(&owner).bind(unsent_operation).execute(&store.pool).await.unwrap();
        assert!(store
            .get_site_posting_draft(&owner, unsent_operation)
            .await
            .unwrap()
            .is_none());
        let restarted = store
            .save_site_posting_draft(&owner, unsent_operation, &draft, 0, None, &recovery)
            .await
            .unwrap();
        assert_eq!(restarted.revision, 1);
        assert!(restarted.approved_draft_hash.is_none());
    }
}
