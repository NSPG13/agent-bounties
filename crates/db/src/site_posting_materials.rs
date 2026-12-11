use crate::{site_posting_drafts::draft_has_wallet_activity, PostgresStore};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{FromRow, Postgres, Transaction};
use uuid::Uuid;

#[derive(thiserror::Error, Debug)]
pub enum PostingMaterialError {
    #[error("draft or material not found")]
    NotFound,
    #[error("posting draft or material changed")]
    Conflict,
    #[error("private material storage limit reached")]
    Limit,
    #[error("private material upload rate limit reached")]
    RateLimited,
    #[error("private material storage unavailable")]
    Database(#[from] sqlx::Error),
}

pub struct SealedPostingMaterial<'a> {
    pub id: Uuid,
    pub kind: &'a str,
    pub filename: Option<&'a str>,
    pub size: i32,
    pub sha256: &'a str,
    pub sealed: &'a [u8],
    pub replaces: Option<Uuid>,
}

#[derive(FromRow, Serialize)]
pub struct PostingMaterialSummary {
    pub id: Uuid,
    pub kind: String,
    pub filename: Option<String>,
    pub size: i32,
}

#[derive(FromRow)]
struct ExistingMaterial {
    kind: String,
    filename: Option<String>,
    size: i32,
    sha256: String,
}

#[derive(FromRow, PartialEq, Eq)]
pub struct PostingMaterialDestination {
    pub bounty_id: String,
    pub bounty_contract: String,
    pub creator: String,
    pub terms_hash: String,
}

#[derive(FromRow)]
pub struct PendingPostingMaterial {
    pub id: Uuid,
    pub account_id: String,
    pub operation_id: Uuid,
    pub kind: String,
    pub filename: Option<String>,
    pub size: i32,
    pub sha256: String,
    pub prepared_at: DateTime<Utc>,
    #[sqlx(flatten)]
    pub destination: PostingMaterialDestination,
}

const PENDING_FIELDS: &str = "
    m.id, m.account_id, m.operation_id, m.kind, m.filename, m.size, m.sha256,
    d.prepared_at, d.bounty_id, d.bounty_contract, d.creator, d.terms_hash
    FROM site_posting_materials m
    JOIN site_posting_material_destinations d USING (account_id, operation_id)
";

async fn lock_editable_draft(
    tx: &mut Transaction<'_, Postgres>,
    account_id: &str,
    operation_id: Uuid,
) -> Result<(), PostingMaterialError> {
    // The draft save, renewal and delete paths already serialize on this owner key.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 3671))")
        .bind(account_id)
        .execute(&mut **tx)
        .await?;
    let Some((state, retired, reserved, bound)) =
        sqlx::query_as::<_, (serde_json::Value, bool, bool, bool)>(
            "SELECT recovery_state, EXISTS (
             SELECT 1 FROM posting_authorization_retirements r
             WHERE r.account_id = d.account_id AND r.operation_id = d.operation_id
         ), EXISTS (
             SELECT 1 FROM posting_creation_relays r
             WHERE r.account_id = d.account_id AND r.operation_id = d.operation_id
         ), EXISTS (
             SELECT 1 FROM site_posting_material_destinations m
             WHERE m.account_id = d.account_id AND m.operation_id = d.operation_id
         ) FROM site_posting_drafts d
         WHERE d.account_id = $1 AND d.operation_id = $2 AND d.expires_at > now()
         FOR UPDATE",
        )
        .bind(account_id)
        .bind(operation_id)
        .fetch_optional(&mut **tx)
        .await?
    else {
        return Err(PostingMaterialError::NotFound);
    };
    if retired || reserved || bound || draft_has_wallet_activity(&state) {
        return Err(PostingMaterialError::Conflict);
    }
    Ok(())
}

impl PostgresStore {
    pub async fn check_site_posting_material_upload(
        &self,
        account_id: &str,
        operation_id: Uuid,
    ) -> Result<(), PostingMaterialError> {
        let mut tx = self.pool.begin().await?;
        lock_editable_draft(&mut tx, account_id, operation_id).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Freeze the materials against the server-derived destination before funding.
    /// A retry of the same plan succeeds even after the creation step is recorded.
    pub async fn bind_site_posting_materials(
        &self,
        account_id: &str,
        operation_id: Uuid,
        approved_hash: &str,
        destination: &PostingMaterialDestination,
    ) -> Result<(), PostingMaterialError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 3671))")
            .bind(account_id)
            .execute(&mut *tx)
            .await?;
        let owned_wallet: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM site_auth_wallets
                WHERE account_key = $1 AND wallet_address = $2 AND chain_id = 8453)",
        )
        .bind(account_id)
        .bind(&destination.creator)
        .fetch_one(&mut *tx)
        .await?;
        if !owned_wallet {
            return Err(PostingMaterialError::NotFound);
        }
        let Some((state, saved_hash, saved_approval, retired)) =
            sqlx::query_as::<_, (serde_json::Value, String, Option<String>, bool)>(
                "SELECT recovery_state, draft_hash, approved_draft_hash, EXISTS (
                     SELECT 1 FROM posting_authorization_retirements r
                     WHERE r.account_id = d.account_id AND r.operation_id = d.operation_id
                 ) FROM site_posting_drafts d
                 WHERE d.account_id = $1 AND d.operation_id = $2 AND d.expires_at > now()
                 FOR UPDATE",
            )
            .bind(account_id)
            .bind(operation_id)
            .fetch_optional(&mut *tx)
            .await?
        else {
            return Err(PostingMaterialError::NotFound);
        };
        if retired
            || saved_hash != approved_hash
            || saved_approval.as_deref() != Some(approved_hash)
        {
            return Err(PostingMaterialError::Conflict);
        }
        let prior = sqlx::query_as::<_, PostingMaterialDestination>(
            "SELECT bounty_id, bounty_contract, creator, terms_hash
             FROM site_posting_material_destinations WHERE account_id = $1 AND operation_id = $2",
        )
        .bind(account_id)
        .bind(operation_id)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(prior) = prior {
            return if prior == *destination {
                Ok(())
            } else {
                Err(PostingMaterialError::Conflict)
            };
        }
        let awaiting_creation = state["phase"] == "v2_creation_pending"
            && state["bounty_id"]
                .as_str()
                .is_some_and(|id| id.eq_ignore_ascii_case(&destination.bounty_id))
            && state["bounty_contract"]
                .as_str()
                .is_some_and(|address| address.eq_ignore_ascii_case(&destination.bounty_contract))
            && state["authorizationIssued"] != serde_json::Value::Bool(true)
            && state.get("continuation_hash").is_none()
            && state.get("submission_attempt_id").is_none();
        if draft_has_wallet_activity(&state) && !awaiting_creation {
            return Err(PostingMaterialError::Conflict);
        }
        let written = sqlx::query(
            "INSERT INTO site_posting_material_destinations
             (account_id, operation_id, bounty_id, bounty_contract, creator, terms_hash, approved_draft_hash)
             SELECT $1, $2, $3, $4, $5, $6, $7
             WHERE EXISTS (SELECT 1 FROM site_posting_materials
               WHERE account_id = $1 AND operation_id = $2 AND sealed IS NOT NULL AND expires_at > now())
             ON CONFLICT DO NOTHING",
        )
        .bind(account_id)
        .bind(operation_id)
        .bind(&destination.bounty_id)
        .bind(&destination.bounty_contract)
        .bind(&destination.creator)
        .bind(&destination.terms_hash)
        .bind(approved_hash)
        .execute(&mut *tx)
        .await?;
        if written.rows_affected() != 1 {
            return Err(PostingMaterialError::Conflict);
        }
        tx.commit().await?;
        Ok(())
    }

    // Candidate metadata contains no sealed bytes. The API still checks each
    // destination against a current canonical projection before release.
    pub async fn has_pending_site_posting_materials(&self) -> Result<bool, PostingMaterialError> {
        Ok(sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM site_posting_material_destinations
             JOIN site_posting_materials USING (account_id, operation_id) WHERE sealed IS NOT NULL)",
        )
        .fetch_one(&self.pool)
        .await?)
    }

    pub async fn pending_site_posting_materials(
        &self,
        after: Option<Uuid>,
        funded_ids: &[String],
        limit: i64,
    ) -> Result<Vec<PendingPostingMaterial>, PostingMaterialError> {
        let query = format!(
            "SELECT {PENDING_FIELDS} WHERE m.sealed IS NOT NULL AND ($1::uuid IS NULL OR m.id > $1)
             AND d.bounty_id = ANY($2) ORDER BY m.id LIMIT $3"
        );
        Ok(sqlx::query_as(&query)
            .bind(after)
            .bind(funded_ids)
            .bind(limit)
            .fetch_all(&self.pool)
            .await?)
    }

    pub async fn pending_site_posting_material(
        &self,
        id: Uuid,
    ) -> Result<Option<PendingPostingMaterial>, PostingMaterialError> {
        let query = format!("SELECT {PENDING_FIELDS} WHERE m.id = $1 AND m.sealed IS NOT NULL");
        Ok(sqlx::query_as(&query)
            .bind(id)
            .fetch_optional(&self.pool)
            .await?)
    }

    pub async fn sealed_site_posting_material(
        &self,
        material: &PendingPostingMaterial,
    ) -> Result<Option<Vec<u8>>, PostingMaterialError> {
        Ok(sqlx::query_scalar(
            "SELECT sealed FROM site_posting_materials WHERE id = $1 AND sha256 = $2
             AND sealed IS NOT NULL",
        )
        .bind(material.id)
        .bind(&material.sha256)
        .fetch_optional(&self.pool)
        .await?)
    }

    /// A lost acknowledgement may be retried after the ciphertext was removed.
    pub async fn acknowledge_site_posting_material(
        &self,
        id: Uuid,
        bounty_id: &str,
        sha256: &str,
    ) -> Result<bool, PostingMaterialError> {
        Ok(sqlx::query(
            "UPDATE site_posting_materials m SET sealed = NULL
             FROM site_posting_material_destinations d
             WHERE m.account_id = d.account_id AND m.operation_id = d.operation_id
                 AND m.id = $1 AND d.bounty_id = $2 AND m.sha256 = $3",
        )
        .bind(id)
        .bind(bounty_id)
        .bind(sha256)
        .execute(&self.pool)
        .await?
        .rows_affected()
            == 1)
    }

    /// Staging receives sealed bytes only. The author's private draft is the write fence.
    pub async fn stage_site_posting_material(
        &self,
        account_id: &str,
        operation_id: Uuid,
        item: SealedPostingMaterial<'_>,
    ) -> Result<(), PostingMaterialError> {
        let mut tx = self.pool.begin().await?;
        lock_editable_draft(&mut tx, account_id, operation_id).await?;
        // A deleted item keeps its operation ID and fingerprint until the draft expires.
        // Replaying an earlier request cannot restore deleted bytes.
        if let Some(existing) = sqlx::query_as::<_, ExistingMaterial>(
            "SELECT kind, filename, size, sha256 FROM site_posting_materials
             WHERE id = $1 AND account_id = $2 AND operation_id = $3",
        )
        .bind(item.id)
        .bind(account_id)
        .bind(operation_id)
        .fetch_optional(&mut *tx)
        .await?
        {
            return if existing.kind == item.kind
                && existing.filename.as_deref() == item.filename
                && existing.size == item.size
                && existing.sha256 == item.sha256
            {
                Ok(())
            } else {
                Err(PostingMaterialError::Conflict)
            };
        }
        let (records, recent, today): (i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM site_posting_materials WHERE account_id = $1 AND operation_id = $2),
                count(*) FILTER (WHERE created_at > now() - interval '1 hour'),
                coalesce(sum(size), 0)
             FROM site_posting_material_upload_usage WHERE account_id = $1
             AND created_at > now() - interval '24 hours'",
        )
        .bind(account_id)
        .bind(operation_id)
        .fetch_one(&mut *tx)
        .await?;
        if records >= 128 {
            return Err(PostingMaterialError::Limit);
        }
        if recent >= 30 || today + i64::from(item.size) > 500 * 1024 * 1024 {
            return Err(PostingMaterialError::RateLimited);
        }
        if item.kind == "access" {
            let current: Option<Uuid> = sqlx::query_scalar(
                "SELECT id FROM site_posting_materials
                WHERE account_id = $1 AND operation_id = $2 AND kind = 'access'
                    AND sealed IS NOT NULL AND expires_at > now()",
            )
            .bind(account_id)
            .bind(operation_id)
            .fetch_optional(&mut *tx)
            .await?;
            if current != item.replaces {
                return Err(PostingMaterialError::Conflict);
            }
            sqlx::query(
                "UPDATE site_posting_materials SET sealed = NULL
                WHERE account_id = $1 AND operation_id = $2 AND kind = 'access'
                    AND sealed IS NOT NULL",
            )
            .bind(account_id)
            .bind(operation_id)
            .execute(&mut *tx)
            .await?;
        } else {
            if item.replaces.is_some() {
                return Err(PostingMaterialError::Conflict);
            }
            let count: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM site_posting_materials
                WHERE account_id = $1 AND operation_id = $2 AND kind = $3
                    AND sealed IS NOT NULL AND expires_at > now()",
            )
            .bind(account_id)
            .bind(operation_id)
            .bind(item.kind)
            .fetch_one(&mut *tx)
            .await?;
            if (item.kind == "file" && count >= 6) || (item.kind == "image" && count >= 4) {
                return Err(PostingMaterialError::Limit);
            }
        }
        let account_bytes: i64 = sqlx::query_scalar(
            "SELECT coalesce(sum(m.size), 0) FROM site_posting_materials m
            LEFT JOIN site_posting_material_destinations d USING (account_id, operation_id)
            WHERE m.account_id = $1 AND m.sealed IS NOT NULL
            AND (m.expires_at > now() OR d.operation_id IS NOT NULL)",
        )
        .bind(account_id)
        .fetch_one(&mut *tx)
        .await?;
        if account_bytes + i64::from(item.size) > 200 * 1024 * 1024 {
            return Err(PostingMaterialError::Limit);
        }
        let result = sqlx::query(
            "INSERT INTO site_posting_materials
            (id, account_id, operation_id, kind, filename, size, sha256, sealed)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING",
        )
        .bind(item.id)
        .bind(account_id)
        .bind(operation_id)
        .bind(item.kind)
        .bind(item.filename)
        .bind(item.size)
        .bind(item.sha256)
        .bind(item.sealed)
        .execute(&mut *tx)
        .await?;
        if result.rows_affected() != 1 {
            return Err(PostingMaterialError::Conflict);
        }
        sqlx::query(
            "INSERT INTO site_posting_material_upload_usage (id, account_id, size)
             VALUES ($1, $2, $3)",
        )
        .bind(item.id)
        .bind(account_id)
        .bind(item.size)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// These summaries belong only to the signed-in account that owns the draft.
    pub async fn site_posting_materials(
        &self,
        account_id: &str,
        operation_id: Uuid,
    ) -> Result<Vec<PostingMaterialSummary>, PostingMaterialError> {
        Ok(sqlx::query_as(
            "SELECT id, kind, filename, size FROM site_posting_materials
            WHERE account_id = $1 AND operation_id = $2 AND expires_at > now()
                AND sealed IS NOT NULL
            ORDER BY created_at, id",
        )
        .bind(account_id)
        .bind(operation_id)
        .fetch_all(&self.pool)
        .await?)
    }

    pub async fn delete_site_posting_material(
        &self,
        account_id: &str,
        operation_id: Uuid,
        material_id: Uuid,
    ) -> Result<(), PostingMaterialError> {
        let mut tx = self.pool.begin().await?;
        lock_editable_draft(&mut tx, account_id, operation_id).await?;
        sqlx::query(
            "UPDATE site_posting_materials SET sealed = NULL
            WHERE account_id = $1 AND operation_id = $2 AND id = $3 AND sealed IS NOT NULL",
        )
        .bind(account_id)
        .bind(operation_id)
        .bind(material_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn posting_materials_are_owned_and_frozen_and_retries_cannot_restore_deleted_bytes() {
        let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
        let store = PostgresStore::connect(&url).await.unwrap();
        store.migrate().await.unwrap();
        let owner = Uuid::new_v4().simple().to_string().repeat(2);
        let other = Uuid::new_v4().simple().to_string().repeat(2);
        let operation = Uuid::new_v4();
        let draft = json!({"id":operation,"schema":"agent-bounties/posting-draft-v1","draft":{"title":"Bind only this draft"}});
        let approved = crate::site_posting_draft_hash(&draft).unwrap();
        store
            .save_site_posting_draft(&owner, operation, &draft, 0, Some(&approved), &json!({}))
            .await
            .unwrap();
        let first = Uuid::new_v4();
        let second = Uuid::new_v4();
        let sha256 = "a".repeat(64);
        let note = |id, replaces| SealedPostingMaterial {
            id,
            kind: "access",
            filename: None,
            size: 8,
            sha256: &sha256,
            sealed: &[8; 36],
            replaces,
        };
        assert!(matches!(
            store
                .stage_site_posting_material(&other, operation, note(first, None))
                .await,
            Err(PostingMaterialError::NotFound)
        ));
        store
            .stage_site_posting_material(&owner, operation, note(first, None))
            .await
            .unwrap();
        assert!(matches!(
            store
                .stage_site_posting_material(&owner, operation, note(second, None))
                .await,
            Err(PostingMaterialError::Conflict)
        ));
        store
            .stage_site_posting_material(&owner, operation, note(second, Some(first)))
            .await
            .unwrap();
        store
            .stage_site_posting_material(&owner, operation, note(first, None))
            .await
            .unwrap();
        let current = store
            .site_posting_materials(&owner, operation)
            .await
            .unwrap();
        assert_eq!(current.len(), 1);
        assert_eq!(current[0].id, second);
        assert!(store
            .site_posting_materials(&other, operation)
            .await
            .unwrap()
            .is_empty());
        let destination = PostingMaterialDestination {
            bounty_id: format!("0x{}", "1".repeat(64)),
            bounty_contract: format!("0x{}", "2".repeat(40)),
            creator: format!("0x{}", "3".repeat(40)),
            terms_hash: format!("0x{}", "4".repeat(64)),
        };
        assert!(matches!(
            store
                .bind_site_posting_materials(&owner, operation, &approved, &destination)
                .await,
            Err(PostingMaterialError::NotFound)
        ));
        store
            .upsert_site_auth_account(&owner, "github", &owner, "Owner", "", "")
            .await
            .unwrap();
        store
            .link_site_auth_wallet(&owner, &destination.creator, 8453)
            .await
            .unwrap();
        assert!(matches!(
            store
                .bind_site_posting_materials(&owner, operation, &sha256, &destination)
                .await,
            Err(PostingMaterialError::Conflict)
        ));
        let existing_draft = store
            .get_site_posting_draft(&owner, operation)
            .await
            .unwrap()
            .unwrap();
        let mut checkpoint = json!({
            "bounty_id": destination.bounty_id,
            "bounty_contract": destination.bounty_contract,
            "phase": "v2_allowance_sending",
            "wallet_method": "eth_sendTransaction",
            "transactions": []
        });
        let before_allowance = store
            .save_site_posting_draft(
                &owner,
                operation,
                &existing_draft.draft,
                existing_draft.revision,
                Some(&approved),
                &checkpoint,
            )
            .await
            .unwrap();
        assert!(matches!(
            store
                .bind_site_posting_materials(&owner, operation, &approved, &destination)
                .await,
            Err(PostingMaterialError::Conflict)
        ));
        let cancelled = store
            .save_site_posting_draft(
                &owner,
                operation,
                &existing_draft.draft,
                before_allowance.revision,
                Some(&approved),
                &json!({}),
            )
            .await
            .unwrap();
        store
            .check_site_posting_material_upload(&owner, operation)
            .await
            .unwrap();
        checkpoint["phase"] = json!("v2_creation_pending");
        checkpoint["transactions"] = json!([format!("0x{}", "5".repeat(64))]);
        store
            .save_site_posting_draft(
                &owner,
                operation,
                &existing_draft.draft,
                cancelled.revision,
                Some(&approved),
                &checkpoint,
            )
            .await
            .unwrap();
        let other_destination = PostingMaterialDestination {
            bounty_contract: format!("0x{}", "6".repeat(40)),
            bounty_id: destination.bounty_id.clone(),
            creator: destination.creator.clone(),
            terms_hash: destination.terms_hash.clone(),
        };
        assert!(matches!(
            store
                .bind_site_posting_materials(&owner, operation, &approved, &other_destination)
                .await,
            Err(PostingMaterialError::Conflict)
        ));
        store
            .bind_site_posting_materials(&owner, operation, &approved, &destination)
            .await
            .unwrap();
        store
            .bind_site_posting_materials(&owner, operation, &approved, &destination)
            .await
            .unwrap();
        assert!(matches!(
            store
                .delete_site_posting_material(&owner, operation, second)
                .await,
            Err(PostingMaterialError::Conflict)
        ));
        assert!(store
            .pending_site_posting_materials(None, &[], 10)
            .await
            .unwrap()
            .is_empty());
        let mut pending = store
            .pending_site_posting_materials(None, std::slice::from_ref(&destination.bounty_id), 10)
            .await
            .unwrap();
        assert_eq!(pending.len(), 1);
        let material = pending.pop().unwrap();
        assert_eq!(material.id, second);
        assert_eq!(
            store
                .sealed_site_posting_material(&material)
                .await
                .unwrap()
                .unwrap(),
            &[8; 36]
        );
        assert!(!store
            .acknowledge_site_posting_material(second, &destination.bounty_id, "wrong")
            .await
            .unwrap());
        for _ in 0..2 {
            assert!(store
                .acknowledge_site_posting_material(second, &destination.bounty_id, &sha256)
                .await
                .unwrap());
        }
        assert!(store
            .pending_site_posting_material(second)
            .await
            .unwrap()
            .is_none());
        assert!(store
            .sealed_site_posting_material(&material)
            .await
            .unwrap()
            .is_none());

        // Replaying the old upload did not charge quota. Deleting a different
        // draft and its ciphertext does not replenish the account's quota.
        let next_operation = Uuid::new_v4();
        let mut next_draft = draft;
        next_draft["id"] = json!(next_operation);
        store
            .save_site_posting_draft(&owner, next_operation, &next_draft, 0, None, &json!({}))
            .await
            .unwrap();
        let mut replaces = None;
        for _ in 0..28 {
            let id = Uuid::new_v4();
            store
                .stage_site_posting_material(&owner, next_operation, note(id, replaces))
                .await
                .unwrap();
            replaces = Some(id);
        }
        store
            .delete_site_posting_draft(&owner, next_operation, 1)
            .await
            .unwrap();
        let last_operation = Uuid::new_v4();
        next_draft["id"] = json!(last_operation);
        store
            .save_site_posting_draft(&owner, last_operation, &next_draft, 0, None, &json!({}))
            .await
            .unwrap();
        assert!(matches!(
            store
                .stage_site_posting_material(&owner, last_operation, note(Uuid::new_v4(), None))
                .await,
            Err(PostingMaterialError::RateLimited)
        ));
    }
}
