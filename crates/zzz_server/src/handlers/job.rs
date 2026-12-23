//! Generic job handlers — what works on any job, whatever its kind.
//!
//! Spine signature `(Value, NoDbActionContext<'_>, Arc<App>)`. Jobs are scoped to
//! the account that created them: another account's job id behaves exactly
//! like an unknown one.

use std::sync::Arc;

use fuz_actions::NoDbActionContext;
use fuz_http::{JsonrpcError, deserialize_wire_uuid, parse_strict_params};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::handlers::{App, caller_account_id, not_found_error};
use crate::job_manager::JobNotFound;

/// No job has this id, for this account (`not_found`).
pub const ERROR_JOB_NOT_FOUND: &str = "job_not_found";

/// Input for `job_cancel` — twin of `JobCancelInput`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct JobCancelInput {
    #[serde(deserialize_with = "deserialize_wire_uuid")]
    job_id: Uuid,
}

/// `job_cancel` — stop a job.
///
/// A queued one never starts, and the running one has its tool process
/// killed. Cancelling a job that's already over does nothing. For a
/// job that wasn't over, its `job_changed` notification carries the outcome.
///
/// # Errors
///
/// `invalid_params` for a malformed input; `not_found` (`job_not_found`) for
/// an unknown id or another account's job.
#[expect(
    clippy::unused_async,
    reason = "kept `async` like every other handler, whose spec builder awaits it"
)]
pub async fn job_cancel(
    params: Value,
    ctx: NoDbActionContext<'_>,
    app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let input: JobCancelInput = parse_strict_params(params)?;
    let owner = caller_account_id(&ctx.auth)?;
    app.job_manager
        .cancel(&app, owner, input.job_id)
        .map_err(|JobNotFound| not_found_error("job not found", ERROR_JOB_NOT_FOUND))?;
    Ok(Value::Null)
}
