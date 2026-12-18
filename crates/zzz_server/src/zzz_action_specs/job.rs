//! `ActionSpec` builders for the generic job methods.
//!
//! Mirrors `src/lib/action_specs.ts`'s `job_cancel` (`side_effects: true`,
//! account-grain). Jobs live in daemon memory; nothing here touches the DB.
//! Each kind of job has its own create action (`transcription_create`, with
//! the media specs); what's here works on any job.

use std::sync::Arc;

use fuz_actions::{ActionSpec, NoDbActionContext, NoDbActionHandler};
use fuz_auth::{AuthSpec, CredentialGate, IdAccess, IdAccessGrain};
use fuz_http::InputShape;
use serde_json::Value;

use crate::handlers::App;
use crate::handlers::job;

#[must_use]
pub fn build_job_specs(app: Arc<App>) -> Vec<ActionSpec> {
    vec![job_cancel_spec(app)]
}

fn job_cancel_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { job::job_cancel(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "job_cancel",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
    .with_id_access(&[("job_id", IdAccess::Own(IdAccessGrain::Account))])
}
