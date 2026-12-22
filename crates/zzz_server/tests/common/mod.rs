//! What `zzz_server`'s suites share.

use fuz_testing::{TestEngine, TestingDbOptions};
use zzz_server::ZZZ_MIGRATION_NAMESPACES;

/// The suites' database: the chain `zzzd` runs, no scratch DDL.
pub const DB: TestingDbOptions<'static> = TestingDbOptions {
    suite: "zzz_server",
    migrations: ZZZ_MIGRATION_NAMESPACES,
    setup_sql: None,
    engine: TestEngine::Any,
};
