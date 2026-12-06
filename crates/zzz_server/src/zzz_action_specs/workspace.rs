//! `ActionSpec` builders for the workspace methods.
//!
//! Mirrors `src/lib/action_specs.ts`'s `workspace_load` (read-only) and
//! `workspace_save` (`side_effects: true`), both account-grain: the saved
//! workspaces are the account's, in `zzz_workspace`.

use std::sync::Arc;

use fuz_actions::{ActionContext, ActionHandler, ActionSpec};
use fuz_auth::{AuthSpec, CredentialGate};
use fuz_http::InputShape;
use serde_json::Value;

use crate::handlers::App;
use crate::handlers::workspace;

#[must_use]
pub fn build_workspace_specs(app: Arc<App>) -> Vec<ActionSpec> {
    vec![
        workspace_load_spec(Arc::clone(&app)),
        workspace_save_spec(app),
    ]
}

fn workspace_load_spec(app: Arc<App>) -> ActionSpec {
    let handler: ActionHandler = Arc::new(move |params: Value, ctx: ActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { workspace::workspace_load(params, ctx, app).await })
    });
    ActionSpec::read_only(
        "workspace_load",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        handler,
    )
}

fn workspace_save_spec(app: Arc<App>) -> ActionSpec {
    let handler: ActionHandler = Arc::new(move |params: Value, ctx: ActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { workspace::workspace_save(params, ctx, app).await })
    });
    ActionSpec::with_side_effects(
        "workspace_save",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        handler,
    )
}
