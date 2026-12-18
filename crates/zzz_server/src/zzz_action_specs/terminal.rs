//! `ActionSpec` builders for terminal methods.

use std::sync::Arc;

use fuz_actions::{ActionSpec, NoDbActionContext, NoDbActionHandler};
use fuz_auth::{AuthSpec, CredentialGate, IdAccess, IdAccessGrain};
use fuz_http::InputShape;
use serde_json::Value;

use crate::handlers::App;
use crate::handlers::terminal;

#[must_use]
pub fn build_terminal_specs(app: Arc<App>) -> Vec<ActionSpec> {
    vec![
        terminal_create_spec(Arc::clone(&app)),
        terminal_data_send_spec(Arc::clone(&app)),
        terminal_resize_spec(Arc::clone(&app)),
        terminal_ack_spec(Arc::clone(&app)),
        terminal_close_spec(app),
    ]
}

fn terminal_create_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { terminal::terminal_create(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "terminal_create",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}

fn terminal_data_send_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { terminal::terminal_data_send(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "terminal_data_send",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
    .with_id_access(&[("terminal_id", IdAccess::Own(IdAccessGrain::Account))])
}

fn terminal_resize_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { terminal::terminal_resize(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "terminal_resize",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
    .with_id_access(&[("terminal_id", IdAccess::Own(IdAccessGrain::Account))])
}

fn terminal_ack_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { terminal::terminal_ack(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "terminal_ack",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
    .with_id_access(&[("terminal_id", IdAccess::Own(IdAccessGrain::Account))])
}

fn terminal_close_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { terminal::terminal_close(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "terminal_close",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
    .with_id_access(&[("terminal_id", IdAccess::Own(IdAccessGrain::Account))])
}
