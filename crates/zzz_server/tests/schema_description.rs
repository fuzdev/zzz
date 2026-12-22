//! The committed description of `zzzd`'s whole PostgreSQL schema.
//!
//! Bootstraps the chain `zzzd` runs (`ZZZ_MIGRATION_NAMESPACES`) on a
//! PostgreSQL database of its own and holds it to `schema_description.txt`, a
//! line per object as PostgreSQL renders it, through the spine's
//! `fuz_testing::assert_schema_description`. It catches what the column names
//! `tests/db.rs` checks can't: a changed type, default, constraint, or index,
//! and a schema body edited in place. It runs only on PostgreSQL 18, the
//! version CI runs: pglet can't run the statement behind it.
//!
//! ```bash
//! # regenerate after an intentional schema change, then read the diff:
//! UPDATE_SCHEMA_DESCRIPTION=1 FUZ_TEST_POSTGRES_URL=postgres://localhost/postgres \
//!     cargo test -p zzz_server --test suite schema_description:: -- --ignored
//! ```

use std::path::Path;

use fuz_testing::{TestEngine, TestingDbOptions, assert_schema_description};
use zzz_server::ZZZ_MIGRATION_NAMESPACES;

/// The chain `zzzd` runs, no scratch DDL, on PostgreSQL alone.
const DB: TestingDbOptions<'static> = TestingDbOptions {
    suite: "zzz_server",
    migrations: ZZZ_MIGRATION_NAMESPACES,
    setup_sql: None,
    engine: TestEngine::Postgres,
};

#[tokio::test]
#[ignore = "postgres-only: describes the schema from PostgreSQL's catalogs"]
async fn the_schema_is_the_committed_description() {
    let db = DB.open().await;
    assert_schema_description(
        &db,
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("schema_description.txt"),
    )
    .await;
}
