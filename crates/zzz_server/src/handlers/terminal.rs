//! Terminal handlers. Each terminal is owned by the account that created it
//! (see `pty_manager`).
//!
//! Spine signature `(Value, NoDbActionContext<'_>, Arc<App>)`; the
//! closure-captured `Arc<App>` provides the `PtyManager` reach-through.

use std::sync::Arc;

use fuz_actions::NoDbActionContext;
use fuz_auth::{AuditEmitter, AuditEventType, AuditLogEvent};
use fuz_http::{
    JsonrpcError, deserialize_wire_int, deserialize_wire_uuid, internal_error_with_public_message,
    invalid_input_params, invalid_params, not_found, parse_strict_params, queue_overflow,
    serialize_result,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::handlers::filesystem::ERROR_INVALID_PATH;
use crate::handlers::{App, caller_account_id};
use crate::pty_manager::{
    PtyManager, TerminalDisplay, TerminalNotFound, TerminalSpawnError, TerminalWriteError,
};

/// Error reason: `terminal_create`'s `command` doesn't exist — twin of
/// `ERROR_TERMINAL_COMMAND_NOT_FOUND` in `src/lib/terminal_helpers.ts`,
/// declared in the action spec's `error_reasons`.
pub const ERROR_TERMINAL_COMMAND_NOT_FOUND: &str = "terminal_command_not_found";

#[derive(Serialize)]
struct TerminalCreateResult {
    terminal_id: String,
}

#[derive(Serialize)]
struct TerminalCloseResult {
    exit_code: Option<i32>,
}

// -- Inputs (twins of the `Terminal*Input` schemas in `action_specs.ts`) ------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalCreateInput {
    /// Absent: the user's shell ([`crate::pty_manager::user_shell`]).
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    display: Option<TerminalDisplay>,
}

/// The most UTF-16 code units in a [`TerminalDisplay`]'s `name` — twin of
/// `TERMINAL_DISPLAY_NAME_MAX_LENGTH` in `src/lib/action_specs.ts`.
pub const TERMINAL_DISPLAY_NAME_MAX_LENGTH: usize = 256;

/// The most UTF-16 code units in a [`TerminalDisplay`]'s `command` and in
/// each of its `args` — twin of `TERMINAL_DISPLAY_TEXT_MAX_LENGTH`.
pub const TERMINAL_DISPLAY_TEXT_MAX_LENGTH: usize = 4096;

/// The most `args` in a [`TerminalDisplay`] — twin of
/// `TERMINAL_DISPLAY_ARGS_MAX_LENGTH`.
pub const TERMINAL_DISPLAY_ARGS_MAX_LENGTH: usize = 64;

/// Check a `terminal_create` `display`, which the daemon keeps for as long
/// as the terminal runs: bounded as the TS schema bounds it, its strings
/// measured in UTF-16 code units as a JS `length` is.
fn terminal_display(
    display: Option<TerminalDisplay>,
) -> Result<Option<TerminalDisplay>, JsonrpcError> {
    let Some(display) = display else {
        return Ok(None);
    };
    let too_long = |text: &str, max: usize| text.encode_utf16().nth(max).is_some();
    if too_long(&display.name, TERMINAL_DISPLAY_NAME_MAX_LENGTH) {
        return Err(invalid_input_params(
            &format!("'display.name' is longer than {TERMINAL_DISPLAY_NAME_MAX_LENGTH}"),
            None,
        ));
    }
    if display.args.len() > TERMINAL_DISPLAY_ARGS_MAX_LENGTH {
        return Err(invalid_input_params(
            &format!("'display.args' has more than {TERMINAL_DISPLAY_ARGS_MAX_LENGTH} items"),
            None,
        ));
    }
    if std::iter::once(&display.command)
        .chain(&display.args)
        .any(|text| too_long(text, TERMINAL_DISPLAY_TEXT_MAX_LENGTH))
    {
        return Err(invalid_input_params(
            &format!(
                "'display.command' and each of 'display.args' must be at most {TERMINAL_DISPLAY_TEXT_MAX_LENGTH} long"
            ),
            None,
        ));
    }
    Ok(Some(display))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalDataSendInput {
    #[serde(deserialize_with = "deserialize_wire_uuid")]
    terminal_id: Uuid,
    data: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalResizeInput {
    #[serde(deserialize_with = "deserialize_wire_uuid")]
    terminal_id: Uuid,
    /// An integer on the TS twin, so any integral spelling; the range is
    /// [`terminal_dimension`]'s.
    #[serde(deserialize_with = "deserialize_wire_int")]
    cols: u64,
    #[serde(deserialize_with = "deserialize_wire_int")]
    rows: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalCloseInput {
    #[serde(deserialize_with = "deserialize_wire_uuid")]
    terminal_id: Uuid,
    #[serde(default)]
    signal: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalAckInput {
    #[serde(deserialize_with = "deserialize_wire_uuid")]
    terminal_id: Uuid,
    /// The `sent_bytes` of the last `terminal_data` the client finished with.
    /// A non-negative safe integer on the TS twin: the adapter reads any
    /// integral spelling and refuses past `Number.MAX_SAFE_INTEGER`, `u64`
    /// refuses a negative.
    #[serde(deserialize_with = "deserialize_wire_int")]
    bytes: u64,
}

/// Parse `terminal_ack`'s params, refusing what the TS schema refuses — a
/// `bytes` past the safe range included, as the schema's generic
/// `invalid params` (no reason), at params validation ahead of the terminal
/// lookup.
fn parse_terminal_ack_params(params: Value) -> Result<TerminalAckInput, JsonrpcError> {
    parse_strict_params(params)
}

/// Check a terminal dimension (`cols` / `rows`): an integer in `1..=65535`
/// (the `u16` range of a PTY `winsize`). Out-of-range values are rejected
/// rather than truncated — `65536 as u16` would be `0`.
fn terminal_dimension(value: u64, name: &str) -> Result<u16, JsonrpcError> {
    u16::try_from(value)
        .ok()
        .filter(|&dimension| dimension >= 1)
        .ok_or_else(|| {
            invalid_params(
                &format!("'{name}' must be between 1 and {}", u16::MAX),
                None,
            )
        })
}

/// The signal a `terminal_close` sends: `SIGTERM` (the default) or
/// `SIGKILL` — the twin of `TerminalCloseSignal`. Anything else is refused
/// rather than silently sent as `SIGTERM`.
fn close_signal(signal: Option<&str>) -> Result<i32, JsonrpcError> {
    match signal {
        None | Some("SIGTERM") => Ok(libc::SIGTERM),
        Some("SIGKILL") => Ok(libc::SIGKILL),
        Some(other) => Err(invalid_params(
            &format!("unsupported signal {other:?}: expected \"SIGTERM\" or \"SIGKILL\""),
            None,
        )),
    }
}

/// Check a `terminal_create` `cwd`: absolute, so it never resolves against
/// the daemon's own working directory (`~/.zzz` under the CLI).
fn terminal_cwd(cwd: Option<&str>) -> Result<Option<&str>, JsonrpcError> {
    match cwd {
        Some(cwd) if !std::path::Path::new(cwd).is_absolute() => Err(invalid_params(
            &format!("'cwd' must be an absolute path: {cwd:?}"),
            Some(ERROR_INVALID_PATH),
        )),
        cwd => Ok(cwd),
    }
}

/// The reply for a failed spawn: a `command` that doesn't exist is the
/// caller's input, refused as `invalid_params` with
/// [`ERROR_TERMINAL_COMMAND_NOT_FOUND`]; any other failure is internal.
fn terminal_spawn_error(error: &TerminalSpawnError, command: &str) -> JsonrpcError {
    match error {
        TerminalSpawnError::CommandNotFound => invalid_params(
            &format!("command not found: {command:?}"),
            Some(ERROR_TERMINAL_COMMAND_NOT_FOUND),
        ),
        TerminalSpawnError::Failed(message) => internal_error_with_public_message(
            &format!("failed to create terminal: {message}"),
            error,
        ),
    }
}

/// The reply for a terminal the caller doesn't own — an unknown id, one that
/// ended, and another account's are all this same `not_found`, so a
/// terminal's existence isn't observable across accounts.
fn terminal_not_found(_: TerminalNotFound) -> JsonrpcError {
    not_found("terminal", None)
}

/// The account whose terminals a successful `account_delete` /
/// `account_purge` audit event removes — its `target_account_id`. `None` for
/// any other event, a failure, or a row without a target.
fn removed_terminal_owner(event: &AuditLogEvent) -> Option<Uuid> {
    if event.outcome != "success" {
        return None;
    }
    match AuditEventType::from_wire(&event.event_type)? {
        AuditEventType::AccountDelete | AuditEventType::AccountPurge => event.target_account_id,
        _ => None,
    }
}

/// Registers the audit listener that closes a deleted or purged account's
/// terminals and cancels its jobs.
///
/// The spine already revokes the account's sessions, tokens, and sockets;
/// this ends the processes they were driving. Holds `App` weakly — `App`'s
/// action registry holds the emitter.
pub fn register_account_removal_listener(emitter: &AuditEmitter, app: &Arc<App>) {
    let app = Arc::downgrade(app);
    emitter.add_listener(Arc::new(move |event| {
        let app = std::sync::Weak::clone(&app);
        Box::pin(async move {
            let Some(owner) = removed_terminal_owner(&event) else {
                return;
            };
            let Some(app) = app.upgrade() else {
                return;
            };
            let closed = app.pty_manager.close_all_for_account(owner).await;
            if closed > 0 {
                tracing::info!(count = closed, event_type = %event.event_type, "audit listener: closed terminals");
            }
            let cancelled = app.job_manager.cancel_all_for_account(&app, owner);
            if cancelled > 0 {
                tracing::info!(count = cancelled, event_type = %event.event_type, "audit listener: cancelled jobs");
            }
        })
    }));
}

/// `terminal_create` — spawn a PTY for the caller and return its `terminal_id`.
///
/// It runs `command`, or with none the user's shell
/// ([`crate::pty_manager::user_shell`]). Its `cwd` and `display` are kept
/// for `session_load`'s listing.
///
/// # Errors
///
/// `unauthenticated` when the request carries no account; `invalid_params`
/// for a malformed input, a relative `cwd`, a `display` past its bounds, or
/// a `command` that doesn't exist ([`ERROR_TERMINAL_COMMAND_NOT_FOUND`]); an
/// internal error when the spawn fails otherwise.
pub async fn terminal_create(
    params: Value,
    ctx: NoDbActionContext<'_>,
    app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let owner = caller_account_id(&ctx.auth)?;
    let TerminalCreateInput {
        command,
        args,
        cwd,
        display,
    } = parse_strict_params(params)?;
    let cwd = terminal_cwd(cwd.as_deref())?;
    let display = terminal_display(display)?;
    let command =
        command.unwrap_or_else(|| crate::pty_manager::user_shell(std::env::var_os("SHELL")));

    let terminal_id = Uuid::new_v4().to_string();

    PtyManager::spawn(
        Arc::clone(&app),
        owner,
        &terminal_id,
        &command,
        &args,
        cwd,
        display,
    )
    .await
    .map_err(|e| terminal_spawn_error(&e, &command))?;

    serialize_result(TerminalCreateResult { terminal_id })
}

/// `terminal_data_send` — write input to one of the caller's terminals.
///
/// # Errors
///
/// `unauthenticated` when the request carries no account; `invalid_params`
/// for a malformed input; `not_found` for a terminal the caller doesn't own;
/// `queue_overflow` when the terminal's input queue is full.
pub async fn terminal_data_send(
    params: Value,
    ctx: NoDbActionContext<'_>,
    app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let owner = caller_account_id(&ctx.auth)?;
    let input: TerminalDataSendInput = parse_strict_params(params)?;

    app.pty_manager
        .write(owner, &input.terminal_id.to_string(), &input.data)
        .await
        .map_err(|e| match e {
            TerminalWriteError::NotFound(e) => terminal_not_found(e),
            TerminalWriteError::InputFull => queue_overflow(&e.to_string()),
        })?;

    Ok(Value::Null)
}

/// `terminal_resize` — resize one of the caller's terminals.
///
/// # Errors
///
/// `unauthenticated` when the request carries no account; `invalid_params`
/// for a malformed input or a `cols` / `rows` outside `1..=65535`;
/// `not_found` for a terminal the caller doesn't own.
pub async fn terminal_resize(
    params: Value,
    ctx: NoDbActionContext<'_>,
    app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let owner = caller_account_id(&ctx.auth)?;
    let input: TerminalResizeInput = parse_strict_params(params)?;
    let cols = terminal_dimension(input.cols, "cols")?;
    let rows = terminal_dimension(input.rows, "rows")?;

    app.pty_manager
        .resize(owner, &input.terminal_id.to_string(), cols, rows)
        .await
        .map_err(terminal_not_found)?;

    Ok(Value::Null)
}

/// `terminal_ack` — record how much of a terminal's output the caller has
/// taken.
///
/// That paces the terminal against the calling connection (see
/// `pty_manager`). Accepted and ignored over HTTP, where there is no
/// connection receiving output.
///
/// # Errors
///
/// `unauthenticated` when the request carries no account; `invalid_params`
/// for a malformed input or a `bytes` past `Number.MAX_SAFE_INTEGER`;
/// `not_found` for a terminal the caller doesn't own.
pub async fn terminal_ack(
    params: Value,
    ctx: NoDbActionContext<'_>,
    app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let owner = caller_account_id(&ctx.auth)?;
    let input = parse_terminal_ack_params(params)?;

    app.pty_manager
        .ack(
            &app.realtime,
            owner,
            &input.terminal_id.to_string(),
            ctx.connection_id,
            input.bytes,
        )
        .await
        .map_err(terminal_not_found)?;

    Ok(Value::Null)
}

/// `terminal_close` — signal one of the caller's terminals and return its
/// exit code.
///
/// # Errors
///
/// `unauthenticated` when the request carries no account; `invalid_params`
/// for a malformed input or a signal other than `SIGTERM` / `SIGKILL`;
/// `not_found` for a terminal the caller doesn't own.
pub async fn terminal_close(
    params: Value,
    ctx: NoDbActionContext<'_>,
    app: Arc<App>,
) -> Result<Value, JsonrpcError> {
    let owner = caller_account_id(&ctx.auth)?;
    let input: TerminalCloseInput = parse_strict_params(params)?;
    let signal = close_signal(input.signal.as_deref())?;

    let exit_code = app
        .pty_manager
        .close(owner, &input.terminal_id.to_string(), signal)
        .await
        .map_err(terminal_not_found)?;

    serialize_result(TerminalCloseResult { exit_code })
}

#[cfg(test)]
mod tests {
    use fuz_http::{JsonrpcErrorCode, SAFE_INTEGER_MAX};
    use serde_json::json;

    use super::*;

    const NIL_UUID: &str = "00000000-0000-0000-0000-000000000000";

    /// Decode `cols` through the strict input, then range-check it.
    fn dimension(value: &Value) -> Result<u16, JsonrpcError> {
        let input: TerminalResizeInput =
            parse_strict_params(json!({ "terminal_id": NIL_UUID, "cols": value, "rows": 24 }))?;
        terminal_dimension(input.cols, "cols")
    }

    fn assert_invalid_params(result: Result<u16, JsonrpcError>) {
        match result {
            Err(e) => assert_eq!(e.code, JsonrpcErrorCode::InvalidParams),
            Ok(v) => panic!("expected invalid_params, got Ok({v})"),
        }
    }

    #[test]
    fn a_missing_terminal_is_a_plain_not_found() {
        let error = terminal_not_found(TerminalNotFound);
        assert_eq!(error.code, JsonrpcErrorCode::NotFound);
        assert_eq!(error.message, "terminal not found");
        assert!(error.data.is_none(), "nothing to tell unknown from foreign");
    }

    /// A command that doesn't exist is refused as the caller's input —
    /// `invalid_params` with the declared reason — and any other spawn
    /// failure stays internal.
    #[test]
    fn spawn_errors_map_command_not_found_to_its_reason() {
        let error = terminal_spawn_error(&TerminalSpawnError::CommandNotFound, "nope");
        assert_eq!(error.code, JsonrpcErrorCode::InvalidParams);
        assert_eq!(error.message, "command not found: \"nope\"");
        assert_eq!(
            error.data,
            Some(json!({ "reason": ERROR_TERMINAL_COMMAND_NOT_FOUND }))
        );
        assert_eq!(
            fuz_http::jsonrpc_error_code_to_http_status(error.code),
            axum::http::StatusCode::BAD_REQUEST
        );

        let error = terminal_spawn_error(
            &TerminalSpawnError::Failed("PTY spawn failed".to_owned()),
            "sh",
        );
        assert_eq!(error.code, JsonrpcErrorCode::InternalError);
        assert_eq!(error.message, "failed to create terminal: PTY spawn failed");
    }

    /// An internal spawn failure is logged; a command that doesn't exist is
    /// the caller's input, so it isn't.
    #[test]
    fn an_internal_spawn_failure_is_logged_as_an_error() {
        let log = fuz_testing::LogCapture::start();
        let _ = terminal_spawn_error(&TerminalSpawnError::CommandNotFound, "nope");
        assert_eq!(log.events(), []);
        let _ = terminal_spawn_error(
            &TerminalSpawnError::Failed("PTY spawn failed".to_owned()),
            "sh",
        );
        let events = log.events();
        assert_eq!(events.len(), 1, "{events:#?}");
        assert_eq!(events[0].level, tracing::Level::ERROR);
        assert_eq!(events[0].field("error"), Some("PTY spawn failed"));
        assert_eq!(
            events[0].field("context"),
            Some("failed to create terminal: PTY spawn failed")
        );
    }

    #[test]
    fn close_signals_are_sigterm_or_sigkill() {
        assert_eq!(close_signal(None).ok(), Some(libc::SIGTERM));
        assert_eq!(close_signal(Some("SIGTERM")).ok(), Some(libc::SIGTERM));
        assert_eq!(close_signal(Some("SIGKILL")).ok(), Some(libc::SIGKILL));
        for signal in ["SIGINT", "sigkill", "9", "", "SIGHUP"] {
            let error = close_signal(Some(signal)).expect_err(signal);
            assert_eq!(error.code, JsonrpcErrorCode::InvalidParams, "{signal}");
        }
    }

    #[test]
    fn terminal_cwd_must_be_absolute() {
        assert_eq!(terminal_cwd(None).ok(), Some(None));
        assert_eq!(terminal_cwd(Some("/tmp")).ok(), Some(Some("/tmp")));
        for cwd in ["", ".", "tmp", "~/dev", "../x"] {
            let error = terminal_cwd(Some(cwd)).expect_err(cwd);
            assert_eq!(error.code, JsonrpcErrorCode::InvalidParams, "{cwd:?}");
            assert_eq!(
                error.data.as_ref().and_then(|d| d.get("reason")),
                Some(&json!(ERROR_INVALID_PATH)),
                "{cwd:?}"
            );
        }
    }

    /// A `display` is decoded strictly and bounded as the TS schema bounds
    /// it, counting UTF-16 code units: at each bound it's kept, one past it
    /// refused.
    #[test]
    fn terminal_display_is_strict_and_bounded() {
        let create = |display: Value| -> Result<Option<TerminalDisplay>, JsonrpcError> {
            let input: TerminalCreateInput =
                parse_strict_params(json!({ "command": "sh", "display": display }))?;
            terminal_display(input.display)
        };
        let display = |name: &str, command: &str, args: Vec<String>| json!({ "name": name, "command": command, "args": args });
        let kept = create(json!({
            "name": "check",
            "command": "gro",
            "args": ["check"],
            "preset_id": "6f1c2a4e-8b3d-4c5e-9a7f-0b1c2d3e4f50",
        }))
        .unwrap()
        .unwrap();
        assert_eq!(kept.command, "gro");
        assert!(kept.preset_id.is_some());
        assert_eq!(
            create(display("", "ls", vec![]))
                .unwrap()
                .unwrap()
                .preset_id,
            None
        );
        // a character outside the BMP is two code units, as in JS
        let astral = "😀".repeat(TERMINAL_DISPLAY_NAME_MAX_LENGTH / 2);
        let at_bounds = [
            display(&astral, "", vec![]),
            display("", &"x".repeat(TERMINAL_DISPLAY_TEXT_MAX_LENGTH), vec![]),
            display(
                "",
                "",
                vec![
                    "y".repeat(TERMINAL_DISPLAY_TEXT_MAX_LENGTH);
                    TERMINAL_DISPLAY_ARGS_MAX_LENGTH
                ],
            ),
        ];
        for value in at_bounds {
            assert!(create(value).is_ok());
        }
        let past_bounds = [
            display(&format!("{astral}x"), "", vec![]),
            display(
                "",
                &"x".repeat(TERMINAL_DISPLAY_TEXT_MAX_LENGTH + 1),
                vec![],
            ),
            display(
                "",
                "",
                vec!["y".repeat(TERMINAL_DISPLAY_TEXT_MAX_LENGTH + 1)],
            ),
            display(
                "",
                "",
                vec![String::new(); TERMINAL_DISPLAY_ARGS_MAX_LENGTH + 1],
            ),
            json!({ "name": "", "command": "", "args": [], "extra": 1 }),
            json!({ "name": "", "command": "", "args": [], "preset_id": null }),
            json!({ "name": "", "command": "", "args": [], "preset_id": "not-a-uuid" }),
            json!({ "command": "", "args": [] }),
        ];
        for value in past_bounds {
            let error = create(value.clone()).expect_err(&value.to_string());
            assert_eq!(error.code, JsonrpcErrorCode::InvalidParams, "{value}");
        }
    }

    /// `bytes` past `Number.MAX_SAFE_INTEGER` gets the refusal the TS
    /// schema's `int()` answers on the spine — `invalid params`, generic
    /// message, no reason — at params validation, before any terminal lookup
    /// could answer `not_found`.
    #[test]
    fn ack_bytes_past_the_safe_integer_range_are_refused_at_params_validation() {
        use fuz_http::INVALID_PARAMS_MESSAGE;
        let max = SAFE_INTEGER_MAX.unsigned_abs();
        let ack = parse_terminal_ack_params(json!({"terminal_id": NIL_UUID, "bytes": max}))
            .expect("the largest safe integer reaches the handler");
        assert_eq!(ack.bytes, max);
        for bytes in [max + 1, u64::MAX] {
            let error = parse_terminal_ack_params(json!({"terminal_id": NIL_UUID, "bytes": bytes}))
                .err()
                .unwrap_or_else(|| panic!("{bytes} must be refused"));
            assert_eq!(error.code, JsonrpcErrorCode::InvalidParams, "{bytes}");
            assert_eq!(error.message, INVALID_PARAMS_MESSAGE, "{bytes}");
            assert!(error.data.is_none(), "{bytes}: no reason");
        }
    }

    /// The twin's `int()` reads any integral spelling, so `80.0` is a width.
    #[test]
    fn integral_float_spellings_decode() {
        let input: TerminalResizeInput = serde_json::from_str(&format!(
            r#"{{"terminal_id":"{NIL_UUID}","cols":80.0,"rows":2.4e1}}"#
        ))
        .unwrap();
        assert_eq!((input.cols, input.rows), (80, 24));
        assert!(
            serde_json::from_str::<TerminalResizeInput>(&format!(
                r#"{{"terminal_id":"{NIL_UUID}","cols":80.5,"rows":24}}"#
            ))
            .is_err()
        );
        let ack: TerminalAckInput =
            serde_json::from_str(&format!(r#"{{"terminal_id":"{NIL_UUID}","bytes":-0}}"#)).unwrap();
        assert_eq!(ack.bytes, 0);
    }

    #[test]
    fn dimension_accepts_the_u16_range() {
        assert_eq!(dimension(&json!(1)).ok(), Some(1));
        assert_eq!(dimension(&json!(80)).ok(), Some(80));
        assert_eq!(dimension(&json!(65_535)).ok(), Some(u16::MAX));
    }

    #[test]
    fn dimension_rejects_out_of_range_instead_of_truncating() {
        assert_invalid_params(dimension(&json!(0)));
        assert_invalid_params(dimension(&json!(65_536)));
        assert_invalid_params(dimension(&json!(4_294_967_376_u64)));
    }

    fn audit_event(event_type: &str, outcome: &str, target: Option<Uuid>) -> AuditLogEvent {
        AuditLogEvent {
            id: Uuid::new_v4(),
            seq: 1,
            event_type: event_type.to_owned(),
            outcome: outcome.to_owned(),
            actor_id: None,
            account_id: Some(Uuid::new_v4()),
            target_account_id: target,
            target_actor_id: None,
            ip: None,
            created_at: String::new(),
            metadata: None,
        }
    }

    #[test]
    fn removed_accounts_lose_their_terminals() {
        let target = Uuid::new_v4();
        for event_type in ["account_delete", "account_purge"] {
            assert_eq!(
                removed_terminal_owner(&audit_event(event_type, "success", Some(target))),
                Some(target),
                "{event_type}"
            );
            assert_eq!(
                removed_terminal_owner(&audit_event(event_type, "failure", Some(target))),
                None
            );
            // never the acting account when the target is missing
            assert_eq!(
                removed_terminal_owner(&audit_event(event_type, "success", None)),
                None
            );
        }
        for event_type in [
            "account_undelete",
            "logout",
            "session_revoke_all",
            "custom_thing",
        ] {
            assert_eq!(
                removed_terminal_owner(&audit_event(event_type, "success", Some(target))),
                None,
                "{event_type}"
            );
        }
    }

    #[test]
    fn dimension_rejects_non_integers_and_missing() {
        assert_invalid_params(dimension(&json!(-1)));
        assert_invalid_params(dimension(&json!(80.5)));
        assert_invalid_params(dimension(&json!("80")));
        assert_invalid_params(dimension(&Value::Null));
        assert_invalid_params(
            parse_strict_params::<TerminalResizeInput>(json!({ "terminal_id": NIL_UUID }))
                .map(|_| 0),
        );
    }

    #[test]
    fn inputs_are_strict() {
        let create: TerminalCreateInput = parse_strict_params(json!({"command": "sh"})).unwrap();
        assert!(create.args.is_empty() && create.cwd.is_none());
        let create: TerminalCreateInput = parse_strict_params(json!({})).unwrap();
        assert!(create.command.is_none(), "no command: the user's shell");
        let create: TerminalCreateInput = parse_strict_params(json!({
            "command": "sh", "args": ["-c", "true"], "cwd": "/tmp"
        }))
        .unwrap();
        assert_eq!(create.args, ["-c", "true"]);
        assert_eq!(create.command.as_deref(), Some("sh"));

        for params in [
            json!({"command": null}),
            json!({"command": 1}),
            json!({"command": "sh", "extra": 1}),
            json!({"command": "sh", "args": null}),
            json!({"command": "sh", "cwd": null}),
            json!({"command": "sh", "preset_id": NIL_UUID}),
            json!({"command": "sh", "args": [1]}),
        ] {
            assert!(
                parse_strict_params::<TerminalCreateInput>(params.clone()).is_err(),
                "{params}"
            );
        }
        for params in [
            json!({"terminal_id": "abc", "data": "x"}),
            json!({"terminal_id": NIL_UUID, "data": "x", "extra": true}),
            json!({"terminal_id": NIL_UUID}),
        ] {
            assert!(
                parse_strict_params::<TerminalDataSendInput>(params.clone()).is_err(),
                "{params}"
            );
        }
        let ack = parse_terminal_ack_params(json!({"terminal_id": NIL_UUID, "bytes": 0})).unwrap();
        assert_eq!(ack.bytes, 0);
        for params in [
            json!({"terminal_id": NIL_UUID}),
            json!({"terminal_id": NIL_UUID, "bytes": -1}),
            json!({"terminal_id": NIL_UUID, "bytes": 1.5}),
            json!({"terminal_id": NIL_UUID, "bytes": "1"}),
            json!({"terminal_id": NIL_UUID, "bytes": null}),
            json!({"terminal_id": NIL_UUID, "bytes": 1, "extra": true}),
            json!({"terminal_id": "abc", "bytes": 1}),
        ] {
            assert!(
                parse_terminal_ack_params(params.clone()).is_err(),
                "{params}"
            );
        }
        let close: TerminalCloseInput =
            parse_strict_params(json!({ "terminal_id": NIL_UUID })).unwrap();
        assert!(close.signal.is_none());
        assert!(
            parse_strict_params::<TerminalCloseInput>(
                json!({ "terminal_id": NIL_UUID, "signal": null })
            )
            .is_err()
        );
    }
}
