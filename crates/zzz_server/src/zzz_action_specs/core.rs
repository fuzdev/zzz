//! Core `ActionSpec` builders — `ping` (public) and `session_load`
//! (account-grain).
//!
//! Both methods are zzz-namespaced (not in `fuz_actions::PROTOCOL_ACTION_SPECS`
//! / `auth_adapter`), so they ship here.

use std::sync::Arc;

use fuz_actions::{
    ActionContext, ActionOutputHandler, ActionSpec, NoDbActionContext, NoDbActionHandler,
};
use fuz_auth::{AuthSpec, CredentialGate, RateLimitClass};
use fuz_http::InputShape;
use serde_json::Value;

use crate::handlers::App;
use crate::handlers::core;

/// Build the core action specs (`ping`, `session_load`).
#[must_use]
pub fn build_core_specs(app: Arc<App>) -> Vec<ActionSpec> {
    vec![ping_spec(Arc::clone(&app)), session_load_spec(app)]
}

fn ping_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { core::ping(params, ctx, app).await })
    });
    // public, so the rate census requires a class: the IP one, as on `peer/ping`
    ActionSpec::no_db("ping", AuthSpec::public(), InputShape::Void, false, handler)
        .with_rate_limit(RateLimitClass::Ip)
}

fn session_load_spec(app: Arc<App>) -> ActionSpec {
    let handler: ActionOutputHandler = Arc::new(move |params: Value, ctx: ActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { core::session_load(params, ctx, app).await })
    });
    ActionSpec::new_output(
        "session_load",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Void,
        false,
        handler,
    )
}
