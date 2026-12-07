//! Verify an externally migrated database without replaying schema changes.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use sqlx::{Error, PgConnection};

const SETTING: &str = "AGENT_BOUNTIES_RUNTIME_MIGRATION_HISTORIES";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct History {
    schema: String,
    table: String,
    rows: usize,
    sha256: String,
}
fn invalid() -> Error {
    Error::Protocol("runtime migration history or role does not match this deployment".into())
}
fn ident(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && s.bytes().next().is_some_and(|b| b.is_ascii_lowercase())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}
fn hex64(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn checked(raw: &str) -> Result<Vec<History>, Error> {
    if raw.len() > 4096 {
        return Err(invalid());
    }
    let entries: Vec<History> = serde_json::from_str(raw).map_err(|_| invalid())?;
    let mut seen = std::collections::BTreeSet::new();
    if !(1..=4).contains(&entries.len())
        || entries.iter().any(|h| {
            !ident(&h.schema)
                || !ident(&h.table)
                || !hex64(&h.sha256)
                || !(1..=512).contains(&h.rows)
                || !seen.insert((&h.schema, &h.table))
        })
    {
        return Err(invalid());
    }
    Ok(entries)
}
pub(super) async fn verify_if_configured(c: &mut PgConnection) -> Result<bool, Error> {
    let raw = match std::env::var(SETTING) {
        Ok(s) => s,
        Err(std::env::VarError::NotPresent) => return Ok(false),
        Err(_) => return Err(invalid()),
    };
    verify(c, &raw).await?;
    Ok(true)
}
async fn verify(c: &mut PgConnection, raw: &str) -> Result<(), Error> {
    let hs = checked(raw)?;
    let unsafe_role:bool=sqlx::query_scalar("SELECT r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
        OR has_database_privilege(current_user,current_database(),'CREATE')
        OR has_schema_privilege(current_user,'public','CREATE')
        OR EXISTS(SELECT FROM pg_roles x WHERE (x.rolsuper OR x.rolcreaterole OR x.rolcreatedb OR x.rolreplication OR x.rolbypassrls) AND pg_has_role(current_user,x.oid,'MEMBER'))
        OR EXISTS(SELECT FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relkind IN ('r','p','v') AND pg_has_role(current_user,t.relowner,'MEMBER'))
        FROM pg_roles r WHERE r.rolname=current_user").fetch_one(&mut *c).await?;
    if unsafe_role {
        return Err(invalid());
    }
    for h in hs {
        let table = format!("\"{}\".\"{}\"", h.schema, h.table);
        let safe: bool = sqlx::query_scalar(
            "SELECT t.relkind='r' AND NOT pg_has_role(current_user,t.relowner,'MEMBER')
            AND NOT has_schema_privilege(current_user,t.relnamespace,'CREATE')
            AND NOT has_table_privilege(current_user,t.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
            AND NOT has_any_column_privilege(current_user,t.oid,'INSERT,UPDATE')
            FROM pg_class t WHERE t.oid=to_regclass($1)",
        )
        .bind(&table)
        .fetch_optional(&mut *c)
        .await?
        .unwrap_or(false);
        if !safe {
            return Err(invalid());
        }
        let rows: Vec<(String, String)> = sqlx::query_as(&format!(
            "SELECT filename,sha256 FROM {table} ORDER BY filename COLLATE \"C\" LIMIT 513"
        ))
        .fetch_all(&mut *c)
        .await?;
        if rows.len() != h.rows {
            return Err(invalid());
        }
        let mut digest = Sha256::new();
        for (name, hash) in rows {
            if name.is_empty()
                || name.len() > 255
                || !name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                || !hex64(&hash)
            {
                return Err(invalid());
            }
            digest.update(name.as_bytes());
            digest.update([0]);
            digest.update(hash.as_bytes());
            digest.update([b'\n']);
        }
        if hex::encode(digest.finalize()) != h.sha256 {
            return Err(invalid());
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_untrusted_identifiers_and_unbounded_or_duplicate_histories() {
        let mut h = serde_json::json!({"schema":"public","table":"migration_history","rows":8,"sha256":"a".repeat(64)});
        let doc = |v: &serde_json::Value| format!("[{v}]");
        assert!(checked(&doc(&h)).is_ok());
        assert!(checked(&format!("[{h},{h}]")).is_err());
        for value in ["p.q", "p;drop", "p\"", "pg class", "", "UPPER"] {
            h["table"] = value.into();
            assert!(checked(&doc(&h)).is_err());
        }
        h["table"] = "ledger".into();
        h["rows"] = 513.into();
        assert!(checked(&doc(&h)).is_err());
    }
}

#[cfg(test)]
#[tokio::test]
#[ignore = "requires isolated local AGENT_BOUNTIES_TEST_DATABASE_URL"]
async fn nonowner_verifies_exact_history_and_rejects_drift_without_ddl() {
    use sqlx::Connection as _;
    let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
    crate::test_support::assert_isolated_security_database(&url);
    let mut c = PgConnection::connect(&url).await.unwrap();
    let mut tx = c.begin().await.unwrap();
    sqlx::raw_sql("CREATE ROLE ledger_guard_fixture_54 NOLOGIN; CREATE TABLE public.history_fixture54(filename text primary key,sha256 text not null); INSERT INTO public.history_fixture54 VALUES ('001_contract.sql',repeat('a',64)); GRANT USAGE ON SCHEMA public TO ledger_guard_fixture_54; GRANT SELECT ON public.history_fixture54 TO ledger_guard_fixture_54;").execute(&mut *tx).await.unwrap();
    let expected = hex::encode(Sha256::digest(
        format!("001_contract.sql\0{}\n", "a".repeat(64)).as_bytes(),
    ));
    let raw=serde_json::json!([{"schema":"public","table":"history_fixture54","rows":1,"sha256":expected}]).to_string();
    assert!(verify(&mut tx, &raw).await.is_err());
    sqlx::query("SET LOCAL ROLE ledger_guard_fixture_54")
        .execute(&mut *tx)
        .await
        .unwrap();
    verify(&mut tx, &raw).await.unwrap();
    sqlx::query("RESET ROLE").execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE public.history_fixture54 SET sha256=repeat('b',64)")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SET LOCAL ROLE ledger_guard_fixture_54")
        .execute(&mut *tx)
        .await
        .unwrap();
    assert!(verify(&mut tx, &raw).await.is_err());
    sqlx::query("RESET ROLE").execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE public.history_fixture54 SET sha256=repeat('a',64)")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("GRANT UPDATE(sha256) ON public.history_fixture54 TO ledger_guard_fixture_54")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SET LOCAL ROLE ledger_guard_fixture_54")
        .execute(&mut *tx)
        .await
        .unwrap();
    assert!(verify(&mut tx, &raw).await.is_err());
    tx.rollback().await.unwrap();
}
