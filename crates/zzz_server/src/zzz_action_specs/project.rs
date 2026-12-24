//! `ActionSpec` builders for project methods.
//!
//! Mirrors the project specs in `src/lib/action_specs.ts`: `project_list`,
//! `repo_files`, and `project_status` (read-only), `project_open`, `project_close`,
//! `repo_focus`, and `repo_unfocus` (side-effects) — each account-grain
//! (`account: required, actor: none`) like its TS spec.
//!
//! ## Side-effects flag
//!
//! `project_open` / `project_close` / `repo_focus` / `repo_unfocus` carry
//! `side_effects: true`, matching their TS specs. They don't touch the DB
//! (project state is in-memory), but they mutate server state, so the flag
//! keeps them off the side-effect-free `GET /api/rpc` path. `project_close`
//! and `repo_unfocus` are no-db specs; `project_open` and `repo_focus`
//! return an `ActionOutput`, so they take a pooled client they don't use.

use std::sync::Arc;

use fuz_actions::{
    ActionContext, ActionOutputHandler, ActionSpec, NoDbActionContext, NoDbActionHandler,
};
use fuz_auth::{AuthSpec, CredentialGate};
use fuz_http::InputShape;
use serde_json::Value;

use crate::handlers::App;
use crate::handlers::project;

/// Build the project action specs.
///
/// `app` is the long-lived `Arc<App>` from the composition root —
/// cloned once per spec into each handler closure so the handler can
/// reach through to zzz-specific deps (`projects`, `FilerManager`,
/// `ScopedFs`) that `ActionContext` doesn't carry.
#[must_use]
pub fn build_project_specs(app: Arc<App>) -> Vec<ActionSpec> {
    vec![
        project_list_spec(Arc::clone(&app)),
        project_open_spec(Arc::clone(&app)),
        project_close_spec(Arc::clone(&app)),
        repo_focus_spec(Arc::clone(&app)),
        repo_unfocus_spec(Arc::clone(&app)),
        repo_files_spec(Arc::clone(&app)),
        project_status_spec(app),
    ]
}

fn project_list_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { project::project_list(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "project_list",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Void,
        false,
        handler,
    )
}

fn project_open_spec(app: Arc<App>) -> ActionSpec {
    let handler: ActionOutputHandler = Arc::new(move |params: Value, ctx: ActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { project::project_open(params, ctx, app).await })
    });
    ActionSpec::new_output(
        "project_open",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}

fn project_close_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { project::project_close(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "project_close",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}

fn repo_focus_spec(app: Arc<App>) -> ActionSpec {
    let handler: ActionOutputHandler = Arc::new(move |params: Value, ctx: ActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { project::repo_focus(params, ctx, app).await })
    });
    ActionSpec::new_output(
        "repo_focus",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}

fn repo_unfocus_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { project::repo_unfocus(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "repo_unfocus",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}

fn repo_files_spec(app: Arc<App>) -> ActionSpec {
    let handler: ActionOutputHandler = Arc::new(move |params: Value, ctx: ActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { project::repo_files(params, ctx, app).await })
    });
    ActionSpec::new_output(
        "repo_files",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        false,
        handler,
    )
}

fn project_status_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { project::project_status(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "project_status",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        false,
        handler,
    )
}
