//! The Postgres-backed tests of zzz's own tables: the column-projection
//! guard over the chain `zzzd` migrates, and the `zzz_workspace` queries.
//!
//! Each test opens a database of its own through the spine's
//! `fuz_testing::fresh_test_db` (`DB.open()`): an in-process pglet server by
//! default, a created and dropped PostgreSQL database under
//! `FUZ_TEST_POSTGRES_URL`.

use fuz_auth::AUTH_COLUMN_PROJECTIONS;
use fuz_auth::account_queries::query_purge_account;
use fuz_db::DB_COLUMN_PROJECTIONS;
use fuz_testing::{TestEngine, TestingDbOptions, assert_column_projections, seed_account_actor};
use zzz_server::ZZZ_MIGRATION_NAMESPACES;
use zzz_server::migrations::ZZZ_COLUMN_PROJECTIONS;
use zzz_server::workspace_queries::{query_zzz_workspace_get, query_zzz_workspace_upsert};

/// The suites' database: the chain `zzzd` runs, no scratch DDL.
const DB: TestingDbOptions<'static> = TestingDbOptions {
    suite: "zzz_server",
    migrations: ZZZ_MIGRATION_NAMESPACES,
    setup_sql: None,
    engine: TestEngine::Any,
};

/// Every live table is a `*_COLUMNS` const naming exactly its live columns,
/// or a reasoned exemption — a new zzz table fails here until it's
/// registered in `ZZZ_COLUMN_PROJECTIONS`.
#[tokio::test]
async fn columns_match_live_schema() {
    let pool = DB.open().await;
    assert_column_projections(
        &pool,
        &[
            DB_COLUMN_PROJECTIONS,
            AUTH_COLUMN_PROJECTIONS,
            ZZZ_COLUMN_PROJECTIONS,
        ],
    )
    .await;
}

#[tokio::test]
async fn a_workspace_saves_by_account_and_root_the_last_save_winning() {
    let pool = DB.open().await;
    let (alice, _) = seed_account_actor(&pool, "alice").await;
    let (bob, _) = seed_account_actor(&pool, "bob").await;
    let client = pool.get().await.unwrap();
    let root = Some("/home/me/dev/");

    assert_eq!(
        query_zzz_workspace_get(&client, &alice, root)
            .await
            .unwrap(),
        None
    );

    let first = query_zzz_workspace_upsert(&client, &alice, root, 1, r#"{"a":1}"#)
        .await
        .unwrap();
    assert_eq!(first.root.as_deref(), root);
    assert_eq!(first.version, 1);
    let read: serde_json::Value = serde_json::from_str(&first.data).unwrap();
    assert_eq!(read, serde_json::json!({"a": 1}));

    // the same account and root: replaced in place, same row
    let second = query_zzz_workspace_upsert(&client, &alice, root, 2, r#"{"b":2}"#)
        .await
        .unwrap();
    assert_eq!(second.id, first.id);
    assert_eq!(second.version, 2);
    let got = query_zzz_workspace_get(&client, &alice, root)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(got, second);
    let read: serde_json::Value = serde_json::from_str(&got.data).unwrap();
    assert_eq!(read, serde_json::json!({"b": 2}));

    // another account's, and another root's, are their own
    assert_eq!(
        query_zzz_workspace_get(&client, &bob, root).await.unwrap(),
        None
    );
    assert_eq!(
        query_zzz_workspace_get(&client, &alice, Some("/home/me/other/"))
            .await
            .unwrap(),
        None
    );
}

#[tokio::test]
async fn the_window_with_no_project_has_one_workspace_too() {
    let pool = DB.open().await;
    let (alice, _) = seed_account_actor(&pool, "alice").await;
    let client = pool.get().await.unwrap();

    let first = query_zzz_workspace_upsert(&client, &alice, None, 1, "{}")
        .await
        .unwrap();
    assert_eq!(first.root, None);
    // the two `NULL` roots are one key: replaced, not a second row
    let second = query_zzz_workspace_upsert(&client, &alice, None, 1, r#"{"x":true}"#)
        .await
        .unwrap();
    assert_eq!(second.id, first.id);
    let got = query_zzz_workspace_get(&client, &alice, None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(got.id, first.id);
    let count: i64 = client
        .query_one("SELECT COUNT(*) FROM zzz_workspace", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(count, 1);
    // a project's is apart from it
    assert_eq!(
        query_zzz_workspace_get(&client, &alice, Some("/a/"))
            .await
            .unwrap(),
        None
    );
}

#[tokio::test]
async fn the_table_refuses_a_snapshot_that_is_not_an_object() {
    let pool = DB.open().await;
    let (alice, _) = seed_account_actor(&pool, "alice").await;
    let client = pool.get().await.unwrap();
    for data in ["[]", "1", "null", r#""s""#] {
        assert!(
            query_zzz_workspace_upsert(&client, &alice, None, 1, data)
                .await
                .is_err(),
            "{data}"
        );
    }
}

#[tokio::test]
async fn an_accounts_workspaces_go_with_it() {
    let pool = DB.open().await;
    let (alice, _) = seed_account_actor(&pool, "alice").await;
    let (bob, _) = seed_account_actor(&pool, "bob").await;
    let client = pool.get().await.unwrap();
    query_zzz_workspace_upsert(&client, &alice, Some("/a/"), 1, "{}")
        .await
        .unwrap();
    query_zzz_workspace_upsert(&client, &bob, Some("/a/"), 1, "{}")
        .await
        .unwrap();
    query_purge_account(&client, &alice).await.unwrap();
    assert_eq!(
        query_zzz_workspace_get(&client, &alice, Some("/a/"))
            .await
            .unwrap(),
        None
    );
    assert!(
        query_zzz_workspace_get(&client, &bob, Some("/a/"))
            .await
            .unwrap()
            .is_some()
    );
}
