//! `ActionSpec` builders for AI provider methods.
//!
//! - `provider_load_status` — account-grain read.
//! - `completion_create` — account-grain write, a no-db spec: a provider stream
//!   holds no pooled client. The notify routing lives in
//!   `handlers::provider::completion_create`: `Arc<ConnectionRegistry>::send_to(conn_id, …)`
//!   routes streaming `completion_progress` notifications to the originating
//!   WS socket via `ctx.connection_id`.

use std::sync::Arc;

use fuz_actions::{ActionContext, ActionHandler, ActionSpec, NoDbActionContext, NoDbActionHandler};
use fuz_auth::{AuthSpec, CredentialGate};
use fuz_http::InputShape;
use serde_json::Value;

use crate::handlers::App;
use crate::handlers::provider;

#[must_use]
pub fn build_provider_specs(app: Arc<App>) -> Vec<ActionSpec> {
    vec![
        provider_load_status_spec(Arc::clone(&app)),
        completion_create_spec(app),
    ]
}

fn provider_load_status_spec(app: Arc<App>) -> ActionSpec {
    let handler: ActionHandler = Arc::new(move |params: Value, ctx: ActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { provider::provider_load_status(params, ctx, app).await })
    });
    ActionSpec::read_only(
        "provider_load_status",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        handler,
    )
}

fn completion_create_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { provider::completion_create(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "completion_create",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}
