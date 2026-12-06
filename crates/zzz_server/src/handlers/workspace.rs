//! Workspace handlers — an account's saved workspace per project, the
//! frontend's `Workspace` cell as a JSON snapshot (`zzz_workspace`).
//!
//! Spine signature `(Value, ActionContext<'_>, Arc<App>)`. The snapshot is
//! opaque here — its shape and its `version` are the frontend's, which drops
//! one it can't read — so the handlers check only what the table and the
//! twin's input schema need: a root that's an absolute path (or `null`),
//! keyed with its trailing `/`, a positive version, and an object no bigger than
//! [`WORKSPACE_DATA_MAX_BYTES`]. A root isn't a filesystem access: it keys
//! the row, whether its project is open or not (a closing project's
//! workspace is saved as it parks).

use std::sync::Arc;

use fuz_actions::ActionContext;
use fuz_http::{JsonrpcError, internal_error_with_source, invalid_input_params, invalid_params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::handlers::{App, caller_account_id};
use crate::workspace_queries::{query_zzz_workspace_get, query_zzz_workspace_upsert};

/// The largest snapshot `workspace_save` stores, in bytes of compact JSON.
///
/// Generous for a layout and its tabs' view state, far under the transport's
/// 16 MiB cap. Twin of the frontend's `WORKSPACE_DATA_MAX_BYTES`.
pub const WORKSPACE_DATA_MAX_BYTES: usize = 1024 * 1024;

/// The snapshot is over [`WORKSPACE_DATA_MAX_BYTES`] (`invalid_params`).
pub const ERROR_WORKSPACE_TOO_LARGE: &str = "workspace_too_large";

/// The input keys the twin declares nullable — `root`, `null` for the window
/// with no project — exempt from the strict decode's `null` walk.
const WORKSPACE_NULLABLE_KEYS: &[&str] = &["root"];

/// Input for `workspace_load` — twin of `WorkspaceLoadInput`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkspaceLoadInput {
    /// Required, `null` for the window with no project: a `deserialize_with`
    /// field has no implicit default, so a missing `root` is refused.
    #[serde(deserialize_with = "Option::deserialize")]
    root: Option<String>,
}

/// Input for `workspace_save` — twin of `WorkspaceSaveInput`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkspaceSaveInput {
    /// Required, `null` for the window with no project: a `deserialize_with`
    /// field has no implicit default, so a missing `root` is refused.
    #[serde(deserialize_with = "Option::deserialize")]
    root: Option<String>,
    version: i32,
    data: Map<String, Value>,
}

/// A saved snapshot — twin of `SavedWorkspace`.
#[derive(Serialize)]
struct SavedWorkspace {
    version: i32,
    data: Value,
}

/// Output for `workspace_load` — twin of `WorkspaceLoadOutput`.
#[derive(Serialize)]
struct WorkspaceLoadOutput {
    workspace: Option<SavedWorkspace>,
}

/// The root as a key: `None`, or an absolute directory path with its
/// trailing `/` added when missing — the twin's `nullable(DiskfileDirectoryPath)`,
/// which adds it too. A relative path is refused as the twin refuses it. (A
/// NUL anywhere in `params`, which Postgres can't store, never gets here: the
/// dispatcher refuses it first, `params_nul`, as the twin's does.)
fn to_root_key(root: Option<String>) -> Result<Option<String>, JsonrpcError> {
    let Some(mut root) = root else {
        return Ok(None);
    };
    if !root.starts_with('/') {
        return Err(invalid_input_params("root must be an absolute path", None));
    }
    if !root.ends_with('/') {
        root.push('/');
    }
    Ok(Some(root))
}

/// `workspace_load` — the caller's saved workspace at `root`, `null` when
/// none is saved there.
///
/// # Errors
///
/// `invalid_params` for a malformed input; `internal_error` for a failed
/// query (`service_unavailable` when the database is unavailable); a stored
/// snapshot that no longer parses as JSON is an `internal_error` too.
pub async fn workspace_load(
    params: Value,
    ctx: ActionContext<'_>,
    _app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let input: WorkspaceLoadInput =
        fuz_http::parse_strict_params_allowing_null(params, WORKSPACE_NULLABLE_KEYS)?;
    let root = to_root_key(input.root)?;
    let account_id = caller_account_id(&ctx.auth)?;
    let row = fuz_db::action_db_dispatch!(ctx.db, client => {
        query_zzz_workspace_get(client, &account_id, root.as_deref()).await
    })
    .map_err(|e| internal_error_with_source("failed to load the workspace", &e))?;
    let workspace = row
        .map(|row| {
            serde_json::from_str(&row.data)
                .map(|data| SavedWorkspace {
                    version: row.version,
                    data,
                })
                .map_err(|e| internal_error_with_source("failed to read the saved workspace", &e))
        })
        .transpose()?;
    serde_json::to_value(WorkspaceLoadOutput { workspace })
        .map_err(|e| internal_error_with_source("failed to serialize the workspace", &e))
}

/// `workspace_save` — saves the caller's workspace at `root`, replacing the
/// one saved there: the last save wins.
///
/// # Errors
///
/// `invalid_params` for a malformed input, and (`workspace_too_large`) for a
/// snapshot over [`WORKSPACE_DATA_MAX_BYTES`]; `internal_error` for a failed
/// query (`service_unavailable` when the database is unavailable).
pub async fn workspace_save(
    params: Value,
    ctx: ActionContext<'_>,
    _app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let input: WorkspaceSaveInput =
        fuz_http::parse_strict_params_allowing_null(params, WORKSPACE_NULLABLE_KEYS)?;
    let root = to_root_key(input.root)?;
    if input.version < 1 {
        return Err(invalid_input_params("version must be positive", None));
    }
    let data = serde_json::to_string(&input.data)
        .map_err(|e| internal_error_with_source("failed to serialize the workspace", &e))?;
    if data.len() > WORKSPACE_DATA_MAX_BYTES {
        return Err(invalid_params(
            "workspace too large",
            Some(ERROR_WORKSPACE_TOO_LARGE),
        ));
    }
    let account_id = caller_account_id(&ctx.auth)?;
    fuz_db::action_db_dispatch!(ctx.db, client => {
        query_zzz_workspace_upsert(
            client,
            &account_id,
            root.as_deref(),
            input.version,
            &data,
        )
        .await
    })
    .map_err(|e| internal_error_with_source("failed to save the workspace", &e))?;
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_root_is_required_and_nullable() {
        let parse = |v: Value| serde_json::from_value::<WorkspaceLoadInput>(v).map(|i| i.root);
        assert_eq!(parse(serde_json::json!({"root": null})).unwrap(), None);
        assert_eq!(
            parse(serde_json::json!({"root": "/a/"}))
                .unwrap()
                .as_deref(),
            Some("/a/")
        );
        assert!(parse(serde_json::json!({})).is_err());
    }

    #[test]
    fn a_root_is_null_or_an_absolute_directory_its_slash_added() {
        assert_eq!(to_root_key(None).unwrap(), None);
        for (root, key) in [
            ("/home/me/dev/", "/home/me/dev/"),
            ("/home/me/dev", "/home/me/dev/"),
            ("/", "/"),
        ] {
            assert_eq!(
                to_root_key(Some(root.to_owned())).unwrap().as_deref(),
                Some(key)
            );
        }
        for root in ["home/me/", ""] {
            assert!(to_root_key(Some(root.to_owned())).is_err(), "{root:?}");
        }
    }
}
