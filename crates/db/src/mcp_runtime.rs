//! Admission for MCP deployments that share an API-provisioned database.
use super::{DbResult, PostgresStore};
use sha2::{Digest, Sha256};
use sqlx::{Error, PgConnection};

fn invalid() -> Error {
    Error::Protocol("MCP release history is missing or does not match the approved digest".into())
}

fn hex64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

// Hash the complete application ledger in bytewise filename order. The public
// binary needs neither the owner's migration files nor access to treasury.
fn check_history(pin: &str, rows: &[(String, String)]) -> Result<(), Error> {
    if !hex64(pin) || !(1..=512).contains(&rows.len()) {
        return Err(invalid());
    }
    let mut sha = Sha256::new();
    let mut previous = "";
    for (name, hash) in rows {
        if name.as_str() <= previous
            || name.len() > 255
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            || !hex64(hash)
        {
            return Err(invalid());
        }
        previous = name;
        sha.update(name.as_bytes());
        sha.update([0]);
        sha.update(hash.as_bytes());
        sha.update([b'\n']);
    }
    if hex::encode(sha.finalize()) != pin {
        return Err(invalid());
    }
    Ok(())
}

pub(super) async fn require_untracked(c: &mut PgConnection) -> Result<(), Error> {
    let tracked: bool = sqlx::query_scalar(
        "SELECT pg_catalog.to_regclass('public.managed_release_migrations') IS NOT NULL",
    )
    .fetch_one(c)
    .await?;
    if tracked {
        return Err(invalid());
    }
    Ok(())
}

impl PostgresStore {
    /// Only an unpinned installation without a release ledger may bootstrap.
    /// A failed check on a provisioned database never falls back to migrations.
    pub async fn initialize_mcp(&self, pin: Option<&str>) -> DbResult<()> {
        let Some(pin) = pin else {
            // A tracked installation with a missing pin fails before taking the
            // migration lock. Check again under the lock for untracked bootstrap.
            let mut tx = self.pool.begin().await?;
            sqlx::query("SET TRANSACTION READ ONLY")
                .execute(&mut *tx)
                .await?;
            require_untracked(&mut tx).await?;
            tx.commit().await?;
            return self.run_migrations(true).await;
        };
        if !hex64(pin) {
            return Err(invalid().into());
        }
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SET LOCAL statement_timeout = '5s'")
            .execute(&mut *tx)
            .await?;
        verify(&mut tx, pin).await?;
        tx.commit().await?;
        Ok(())
    }
}

async fn verify(c: &mut PgConnection, pin: &str) -> Result<(), Error> {
    let ledger: Option<bool> = sqlx::query_scalar(
        "SELECT relkind='r' AND NOT relrowsecurity FROM pg_catalog.pg_class
         WHERE oid=pg_catalog.to_regclass('public.managed_release_migrations')",
    )
    .fetch_optional(&mut *c)
    .await?;
    if ledger != Some(true) {
        return Err(invalid());
    }
    let rows = sqlx::query_as::<_, (String, String)>(
        r#"SELECT filename,sha256 FROM ONLY public.managed_release_migrations
           ORDER BY filename COLLATE "C" LIMIT 513"#,
    )
    .fetch_all(&mut *c)
    .await?;
    check_history(pin, &rows)?;

    // Check the tables read lazily by MCP as well as the startup entry points.
    // Hydration immediately afterwards reads the remaining core network tables.
    // Resolve the same unqualified names as the runtime, rejecting shadow tables.
    let missing: Option<String> = sqlx::query_scalar(
        r#"WITH required(tbl, cols) AS (VALUES
            ('agents', 'id:uuid handle:text status:text payout_wallet:text created_at:timestamptz'),
            ('eval_runs', 'id:uuid suite:text score:float4 passed:bool created_at:timestamptz'),
            ('autonomous_bounty_events', 'id:uuid log_key:text network:text tx_hash:text block_number:int8 log_index:int8 contract_address:text bounty_id:text kind:text data:jsonb occurred_at:timestamptz block_time_verified:bool'),
            ('autonomous_bounty_terms', 'terms_hash:text policy_hash:text acceptance_criteria_hash:text benchmark_hash:text evidence_schema_hash:text creator_wallet:text document:jsonb created_at:timestamptz'),
            ('autonomous_submission_evidence', 'network:text bounty_contract:text bounty_id:text round:int8 solver_wallet:text artifact_reference:text artifact_hash:text evidence:jsonb evidence_hash:text created_at:timestamptz'),
            ('autonomous_canonical_checkpoints', 'network:text factory_contract:text block_number:int8 block_hash:text invalidated:bool'),
            ('base_indexer_heartbeats', 'network:text escrow_contract:text status:text error_message:text'),
            ('verifier_runtime_checkpoints', 'release_id:text component:text issued_at:timestamptz received_at:timestamptz healthy:bool'),
            ('bounty_image_assets', 'sha256:text mime_type:text content:bytea'),
            ('interface_usage_hourly', 'bucket_started_at:timestamptz interface:text protocol_era:text request_count:int8'),
            ('discovery_route_usage_hourly', 'bucket_started_at:timestamptz interface:text route_family:text interaction_count:int8'),
            ('distribution_rail_usage_hourly', 'bucket_started_at:timestamptz rail:text request_count:int8'),
            ('distribution_acquisitions', 'id:uuid token_hash:text'),
            ('distribution_acquisition_handoffs', 'id:uuid acquisition_id:uuid request_fingerprint:text'),
            ('distribution_handoff_failures', 'acquisition_id:uuid request_fingerprint:text failure_code:text')
        )
        SELECT tbl || '.' || split_part(spec, ':', 1)
        FROM required CROSS JOIN LATERAL pg_catalog.string_to_table(cols, ' ') AS x(spec)
        WHERE NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_class t
            JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid
            JOIN pg_catalog.pg_type ty ON ty.oid=a.atttypid
            WHERE t.oid=pg_catalog.to_regclass(tbl) AND t.relnamespace='public'::regnamespace
              AND t.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped
              AND a.attname=split_part(spec, ':', 1) AND ty.typnamespace='pg_catalog'::regnamespace
              AND ty.typname=split_part(spec, ':', 2)
        ) LIMIT 1"#,
    ).fetch_optional(&mut *c).await?;
    if let Some(column) = missing {
        return Err(Error::Protocol(format!(
            "missing or incompatible MCP column: {column}"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
