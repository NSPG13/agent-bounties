use super::*;

fn fixture_pin() -> String {
    hex::encode(Sha256::digest(format!(
        "001_fixture.sql\0{}\n",
        "a".repeat(64)
    )))
}

#[test]
fn digest_requires_complete_unique_ordered_history() {
    let row = ("001_fixture.sql".to_owned(), "a".repeat(64));
    let pin = fixture_pin();
    check_history(&pin, std::slice::from_ref(&row)).unwrap();
    assert!(check_history(&pin, &[]).is_err());
    assert!(check_history("", std::slice::from_ref(&row)).is_err());
    assert!(check_history(&pin, &[row.clone(), row.clone()]).is_err());
    assert!(check_history(&pin, &[(row.0.clone(), "b".repeat(64))]).is_err());
    assert!(check_history(&pin, &[row, ("002_fixture.sql".into(), "b".repeat(64))]).is_err());
}

#[tokio::test]
#[ignore = "requires isolated local AGENT_BOUNTIES_TEST_DATABASE_URL"]
async fn mcp_admission_checks_the_release_and_required_schema_without_migrations() {
    let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
    crate::test_support::assert_isolated_security_database(&url);
    let store = PostgresStore::connect(&url).await.unwrap();
    // An untracked installation retains normal bootstrap and restart behavior.
    store.initialize_mcp(None).await.unwrap();
    store.initialize_mcp(None).await.unwrap();
    let pin = fixture_pin();
    assert!(store.initialize_mcp(Some(&pin)).await.is_err());

    let mut tx = store.pool.begin().await.unwrap();
    sqlx::raw_sql("CREATE TABLE public.managed_release_migrations(filename text PRIMARY KEY, sha256 text NOT NULL);
        INSERT INTO public.managed_release_migrations VALUES ('001_fixture.sql', repeat('a',64));")
        .execute(&mut *tx).await.unwrap();
    verify(&mut tx, &pin).await.unwrap();
    assert!(require_untracked(&mut tx).await.is_err());
    assert!(verify(&mut tx, &"0".repeat(64)).await.is_err());
    sqlx::query("ALTER TABLE public.autonomous_bounty_events RENAME COLUMN block_time_verified TO missing_clock")
        .execute(&mut *tx).await.unwrap();
    assert!(verify(&mut tx, &pin)
        .await
        .unwrap_err()
        .to_string()
        .contains("block_time_verified"));
    sqlx::query("ALTER TABLE public.autonomous_bounty_events RENAME COLUMN missing_clock TO block_time_verified")
        .execute(&mut *tx).await.unwrap();
    sqlx::query("ALTER TABLE public.autonomous_bounty_terms RENAME TO missing_mcp_terms")
        .execute(&mut *tx)
        .await
        .unwrap();
    assert!(verify(&mut tx, &pin)
        .await
        .unwrap_err()
        .to_string()
        .contains("autonomous_bounty_terms"));
    tx.rollback().await.unwrap();
    store.initialize_mcp(None).await.unwrap();
}
