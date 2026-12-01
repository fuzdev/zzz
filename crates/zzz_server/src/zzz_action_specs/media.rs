//! `ActionSpec` builders for media methods.
//!
//! Mirrors `src/lib/action_specs.ts`'s `media_finalize` and
//! `transcription_create` (`side_effects: true`, account-grain). They write
//! files on disk and touch no DB row, so they are no-db specs: a remux of
//! minutes holds no pooled client.

use std::sync::Arc;

use fuz_actions::{ActionSpec, NoDbActionContext, NoDbActionHandler};
use fuz_auth::{AuthSpec, CredentialGate};
use fuz_http::InputShape;
use serde_json::Value;

use crate::handlers::App;
use crate::handlers::media;

#[must_use]
pub fn build_media_specs(app: Arc<App>) -> Vec<ActionSpec> {
    vec![
        media_finalize_spec(Arc::clone(&app)),
        transcription_create_spec(app),
    ]
}

fn transcription_create_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { media::transcription_create(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "transcription_create",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}

fn media_finalize_spec(app: Arc<App>) -> ActionSpec {
    let handler: NoDbActionHandler = Arc::new(move |params: Value, ctx: NoDbActionContext<'_>| {
        let app = Arc::clone(&app);
        Box::pin(async move { media::media_finalize(params, ctx, app).await })
    });
    ActionSpec::no_db(
        "media_finalize",
        AuthSpec::account_grain(CredentialGate::Any),
        InputShape::Object,
        true,
        handler,
    )
}
