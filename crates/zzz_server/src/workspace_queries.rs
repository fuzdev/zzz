//! Queries for the `zzz_workspace` table: an account's saved workspace per
//! project, keyed by `(account_id, root)` — `root` `None` for the window with
//! no project open.
//!
//! The snapshot is opaque here: `data` is JSON text the handler has bounded
//! and checked is an object, written through `::text::jsonb` (the workspace's
//! `tokio-postgres` has no serde feature) and read back as text.
//!
//! Every function takes any `GenericClient`.

use deadpool_postgres::GenericClient;
use fuz_db::tokio_postgres::{Error, Row};
use fuz_db::{col, iso8601_timestamp_expr, qualify_columns};
use uuid::Uuid;

/// The `zzz_workspace` table's columns, in projection order.
/// `tests/db.rs`'s `columns_match_live_schema` checks they name every live
/// column.
pub const ZZZ_WORKSPACE_COLUMNS: [&str; 6] =
    ["id", "account_id", "root", "version", "data", "updated_at"];

const ZZZ_WORKSPACE_TIMESTAMP_COLUMNS: [&str; 1] = ["updated_at"];

/// A saved workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ZzzWorkspaceRow {
    pub id: Uuid,
    pub account_id: Uuid,
    /// The project's root, `None` for the window with no project open.
    pub root: Option<String>,
    /// The frontend's snapshot version `data` was written at.
    pub version: i32,
    /// The snapshot, as JSON text.
    pub data: String,
    /// UTC ISO-8601, second precision.
    pub updated_at: String,
}

/// The projection over `alias`: `data` as text, `updated_at` as ISO-8601.
fn workspace_cols(alias: &str) -> String {
    let timestamp = iso8601_timestamp_expr(
        &ZZZ_WORKSPACE_COLUMNS,
        &ZZZ_WORKSPACE_TIMESTAMP_COLUMNS,
        alias,
    );
    qualify_columns(&ZZZ_WORKSPACE_COLUMNS, alias, |column| {
        if column == "data" {
            Some(format!("{alias}.data::text"))
        } else {
            timestamp(column)
        }
    })
}

fn decode_workspace(row: &Row) -> ZzzWorkspaceRow {
    ZzzWorkspaceRow {
        id: row.get(col!(ZZZ_WORKSPACE_COLUMNS, "id")),
        account_id: row.get(col!(ZZZ_WORKSPACE_COLUMNS, "account_id")),
        root: row.get(col!(ZZZ_WORKSPACE_COLUMNS, "root")),
        version: row.get(col!(ZZZ_WORKSPACE_COLUMNS, "version")),
        data: row.get(col!(ZZZ_WORKSPACE_COLUMNS, "data")),
        updated_at: row.get(col!(ZZZ_WORKSPACE_COLUMNS, "updated_at")),
    }
}

/// The account's saved workspace at `root`, if any.
///
/// # Errors
///
/// The query's failure.
pub async fn query_zzz_workspace_get(
    client: &(impl GenericClient + ?Sized),
    account_id: &Uuid,
    root: Option<&str>,
) -> Result<Option<ZzzWorkspaceRow>, Error> {
    let sql = format!(
        "SELECT {cols} FROM zzz_workspace w
         WHERE w.account_id = $1 AND w.root IS NOT DISTINCT FROM $2",
        cols = workspace_cols("w"),
    );
    let row = client.query_opt(&sql, &[account_id, &root]).await?;
    Ok(row.as_ref().map(decode_workspace))
}

/// Saves the account's workspace at `root`: inserts it, or replaces the one
/// saved there — the last save wins.
///
/// # Errors
///
/// The query's failure, a `data` that isn't a JSON object among them (the
/// table's check).
pub async fn query_zzz_workspace_upsert(
    client: &(impl GenericClient + ?Sized),
    account_id: &Uuid,
    root: Option<&str>,
    version: i32,
    data: &str,
) -> Result<ZzzWorkspaceRow, Error> {
    let sql = format!(
        // no `AS` alias on the target (pglet takes none): `RETURNING` names the table
        "INSERT INTO zzz_workspace (account_id, root, version, data)
         VALUES ($1, $2, $3, $4::text::jsonb)
         ON CONFLICT (account_id, root) DO UPDATE
         SET version = EXCLUDED.version, data = EXCLUDED.data, updated_at = NOW()
         RETURNING {cols}",
        cols = workspace_cols("zzz_workspace"),
    );
    let row = client
        .query_one(&sql, &[account_id, &root, &version, &data])
        .await?;
    Ok(decode_workspace(&row))
}
