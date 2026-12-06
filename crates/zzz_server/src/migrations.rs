//! zzz's own migration namespace (`zzz`), chained after the spine's auth
//! namespace in [`crate::ZZZ_MIGRATION_NAMESPACES`]: its tables reference
//! `account`.
//!
//! Forward-only: append new entries and never edit one that has shipped.
//! Every statement is guarded (`IF NOT EXISTS`), so a partly migrated
//! database converges.

use fuz_db::{ColumnProjections, Migration, MigrationNamespace};

use crate::workspace_queries::ZZZ_WORKSPACE_COLUMNS;

/// The namespace key in `schema_version`.
pub const ZZZ_MIGRATIONS_NAMESPACE: &str = "zzz";

/// `zzz_workspace`: an account's saved workspace per project — the
/// frontend's `Workspace` cell as JSON, resumed on load.
///
/// - `root` is the project's root directory path, `NULL` for the window with
///   no project open; one row per account and root, the two `NULL`s alike
///   (a unique index `NULLS NOT DISTINCT` — pglet takes it on an index, not
///   a table constraint — which the upsert's `ON CONFLICT` infers).
/// - `id` keys the row apart from that pair, so several workspaces per
///   project can relax the unique constraint later without a new key.
/// - `version` is the frontend's snapshot version (positive), stored beside
///   `data` so a reader can drop a snapshot of another shape without parsing
///   it.
/// - `data` is a JSON object (`@> '{}'`: pglet has no `jsonb_typeof`); its
///   size is the handler's to bound (`WORKSPACE_DATA_MAX_BYTES`).
const ZZZ_WORKSPACE_SCHEMA: &str = r"
CREATE TABLE IF NOT EXISTS zzz_workspace (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES account(id) ON DELETE CASCADE,
    root TEXT,
    version INTEGER NOT NULL,
    data JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT zzz_workspace_version_positive CHECK (version > 0),
    CONSTRAINT zzz_workspace_data_object CHECK (data @> '{}'::jsonb)
);
CREATE UNIQUE INDEX IF NOT EXISTS zzz_workspace_account_root_idx
    ON zzz_workspace (account_id, root) NULLS NOT DISTINCT;
";

const MIGRATIONS: &[Migration] = &[Migration {
    name: "zzz_workspace_schema",
    sql: ZZZ_WORKSPACE_SCHEMA,
}];

/// zzz's migration namespace, run after `fuz_auth::AUTH_MIGRATIONS`.
pub const ZZZ_MIGRATIONS: MigrationNamespace =
    MigrationNamespace::new(ZZZ_MIGRATIONS_NAMESPACE, MIGRATIONS);

/// The `zzz` chain's columns registry, composed with the spine's by the
/// column-projection guard (`tests/db.rs`, `columns_match_live_schema`).
pub const ZZZ_COLUMN_PROJECTIONS: ColumnProjections = ColumnProjections {
    projections: &[("zzz_workspace", &ZZZ_WORKSPACE_COLUMNS)],
    exempt: &[],
};

#[cfg(test)]
mod tests {
    /// The chain `zzzd` runs: no reserved name, no namespace twice.
    #[test]
    fn the_namespace_is_not_reserved() {
        fuz_db::assert_migration_namespaces(crate::ZZZ_MIGRATION_NAMESPACES).unwrap();
    }
}
