pub mod anthropic;
pub mod common;
pub mod gemini;
pub mod openai;
pub mod sse;

use std::collections::HashMap;
use std::fmt;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use fuz_http::{
    ConsumerErrorCode, JsonrpcError, consumer_error, internal_error_with_logged_context,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

// -- Provider name enum -------------------------------------------------------

/// Known AI provider names.
///
/// Matches the TypeScript `ProviderName = 'claude' | 'chatgpt' | 'gemini'`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderName {
    Claude,
    Chatgpt,
    Gemini,
}

impl ProviderName {
    /// Parse a wire-format provider name (lowercase) without going through
    /// `serde_json` — avoids allocating a `Value::String` per request.
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "claude" => Some(Self::Claude),
            "chatgpt" => Some(Self::Chatgpt),
            "gemini" => Some(Self::Gemini),
            _ => None,
        }
    }

    /// The lowercase wire name — the single home for these literals.
    /// `Display`, the serde rename, and each provider's `PROVIDER_NAME`
    /// `&str` all derive from this (the inverse of `parse`).
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Chatgpt => "chatgpt",
            Self::Gemini => "gemini",
        }
    }
}

impl fmt::Display for ProviderName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

// -- Provider status ----------------------------------------------------------

/// Status of an AI provider.
///
/// Mirrors the TypeScript `ProviderStatus` discriminated union — exactly one of
/// `{name, available: true, checked_at}` or
/// `{name, available: false, error, checked_at}`. Modeling it as an enum makes
/// the impossible combinations (available-with-error, unavailable-without-error)
/// unrepresentable rather than holding them off with private constructors; the
/// custom `Serialize` emits the flat wire shape `available`/`error` describe.
#[derive(Debug, Clone)]
pub enum ProviderStatus {
    Available {
        name: ProviderName,
        checked_at: u64,
    },
    Unavailable {
        name: ProviderName,
        checked_at: u64,
        error: String,
    },
}

impl ProviderStatus {
    pub fn available(name: ProviderName) -> Self {
        Self::Available {
            name,
            checked_at: now_millis(),
        }
    }

    pub fn unavailable(name: ProviderName, error: &str) -> Self {
        Self::Unavailable {
            name,
            checked_at: now_millis(),
            error: error.to_owned(),
        }
    }
}

impl Serialize for ProviderStatus {
    /// Flat wire shape: `{name, available, checked_at}` for the available case,
    /// plus `error` for the unavailable one. Field order matches the prior
    /// struct so the serialized bytes are unchanged.
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        match self {
            Self::Available { name, checked_at } => {
                let mut s = serializer.serialize_struct("ProviderStatus", 3)?;
                s.serialize_field("name", name)?;
                s.serialize_field("available", &true)?;
                s.serialize_field("checked_at", checked_at)?;
                s.end()
            }
            Self::Unavailable {
                name,
                checked_at,
                error,
            } => {
                let mut s = serializer.serialize_struct("ProviderStatus", 4)?;
                s.serialize_field("name", name)?;
                s.serialize_field("available", &false)?;
                s.serialize_field("checked_at", checked_at)?;
                s.serialize_field("error", error)?;
                s.end()
            }
        }
    }
}

// -- Completion types ---------------------------------------------------------

/// Options controlling completion generation.
///
/// Server-level defaults (stored on `App`, cloned per-request). An unset
/// field means the provider's default applies.
#[derive(Debug, Clone, Default)]
pub struct CompletionOptions {
    pub frequency_penalty: Option<f64>,
    /// Cap on generated tokens, counting any hidden reasoning/thinking
    /// tokens. `None` uses each provider's default: Anthropic requires a
    /// value, so it sends `anthropic::OUTPUT_TOKEN_MAX_STREAMING` or
    /// `anthropic::OUTPUT_TOKEN_MAX_NON_STREAMING`; `OpenAI` and Gemini omit
    /// the field so the model's own output limit applies — a fixed cap sized
    /// for one model is too small for reasoning models, which can spend it
    /// all thinking and return no text.
    pub output_token_max: Option<u32>,
    pub presence_penalty: Option<f64>,
    pub seed: Option<u64>,
    pub stop_sequences: Option<Vec<String>>,
    pub system_message: String,
    pub temperature: Option<f64>,
    pub top_k: Option<u32>,
    pub top_p: Option<f64>,
}

/// A single message in a completion conversation.
///
/// Matches the TypeScript `CompletionMessage = {role: string, content: string}`.
#[derive(Debug, Clone, Deserialize)]
pub struct CompletionMessage {
    pub role: String,
    pub content: String,
}

/// Options passed to a provider's complete method.
///
/// Streaming is keyed off the presence of a `ProgressSender` argument
/// to `complete`, not a field here — the handler builds the sender from
/// the request's `progressToken` and only constructs one when streaming
/// is requested.
#[derive(Debug)]
pub struct CompletionHandlerOptions {
    pub model: String,
    pub completion_options: CompletionOptions,
    pub completion_messages: Option<Vec<CompletionMessage>>,
    pub prompt: String,
}

/// Callback for sending streaming progress notifications.
///
/// Built by the handler from `ConnectionRegistry::send_to`, the request's
/// connection id, and its `progress_token` — providers invoke it with each
/// chunk and never see the underlying transport.
pub type ProgressSender = Box<dyn Fn(Value) + Send + Sync>;

// -- Provider enum ------------------------------------------------------------

/// Enum-dispatched AI provider.
///
/// Uses enum instead of trait objects: exactly 3 providers, known at compile
/// time. Gives exhaustive matching, no heap indirection, simpler lifetimes.
pub enum Provider {
    Anthropic(anthropic::AnthropicProvider),
    OpenAi(openai::OpenAiProvider),
    Gemini(gemini::GeminiProvider),
}

impl fmt::Debug for Provider {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Provider({})", self.name())
    }
}

impl Provider {
    pub const fn name(&self) -> ProviderName {
        match self {
            Self::Anthropic(_) => ProviderName::Claude,
            Self::OpenAi(_) => ProviderName::Chatgpt,
            Self::Gemini(_) => ProviderName::Gemini,
        }
    }

    pub async fn load_status(&self, reload: bool) -> ProviderStatus {
        match self {
            Self::Anthropic(p) => p.load_status(reload).await,
            Self::OpenAi(p) => p.load_status(reload).await,
            Self::Gemini(p) => p.load_status(reload).await,
        }
    }

    /// Run one completion on this provider.
    ///
    /// # Errors
    ///
    /// The provider's error (see each provider's `complete`).
    pub async fn complete(
        &self,
        options: &CompletionHandlerOptions,
        progress_sender: Option<&ProgressSender>,
        signal: &CancellationToken,
    ) -> Result<Value, JsonrpcError> {
        match self {
            Self::Anthropic(p) => p.complete(options, progress_sender, signal).await,
            Self::OpenAi(p) => p.complete(options, progress_sender, signal).await,
            Self::Gemini(p) => p.complete(options, progress_sender, signal).await,
        }
    }
}

// -- Provider manager ---------------------------------------------------------

/// Manages all AI providers.
///
/// Constructed once in `main`, stored in `App`.
pub struct ProviderManager {
    providers: HashMap<ProviderName, Provider>,
}

impl fmt::Debug for ProviderManager {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProviderManager")
            .field("providers", &self.providers.keys().collect::<Vec<_>>())
            .finish()
    }
}

impl Default for ProviderManager {
    fn default() -> Self {
        Self::new()
    }
}

impl ProviderManager {
    pub fn new() -> Self {
        Self {
            providers: HashMap::new(),
        }
    }

    pub fn add(&mut self, provider: Provider) {
        self.providers.insert(provider.name(), provider);
    }

    pub fn get(&self, name: ProviderName) -> Option<&Provider> {
        self.providers.get(&name)
    }

    /// Get a provider by name.
    ///
    /// # Errors
    ///
    /// An internal error with the spine's fixed message when no provider is
    /// registered under `name`, which the log names.
    pub fn require(&self, name: ProviderName) -> Result<&Provider, JsonrpcError> {
        self.get(name).ok_or_else(|| {
            internal_error_with_logged_context(&format!("provider not found: {name}"))
        })
    }

    /// Iterate all providers (for `session_load` status collection).
    pub fn all(&self) -> impl Iterator<Item = &Provider> {
        self.providers.values()
    }
}

// -- Error helpers ------------------------------------------------------------

pub const PROVIDER_ERROR_NEEDS_API_KEY: &str = "needs API key";

/// zzz's `ai_provider_error` code: `-32020`, answering HTTP 502.
///
/// The twin of `JSONRPC_ERROR_CODES.ai_provider_error` and its
/// `register_jsonrpc_error_code` call in `src/lib/zzz_jsonrpc_errors.ts`.
pub const AI_PROVIDER_ERROR: ConsumerErrorCode =
    ConsumerErrorCode::new(-32020, StatusCode::BAD_GATEWAY);

/// A provider failure: [`AI_PROVIDER_ERROR`] with the message
/// `"{provider_name}: {message}"`, as the TS twin's
/// `jsonrpc_errors.ai_provider_error(provider, message)` builds it.
///
/// Every provider failure answers this — a missing or invalid API key, a
/// transport failure, a non-2xx from the provider's API, an unreadable
/// response, a refused or filtered reply — not `internal_error`: each is a
/// condition of the provider or its configuration, not a zzz crash.
pub fn ai_provider_error(provider_name: &str, message: &str) -> JsonrpcError {
    consumer_error(
        AI_PROVIDER_ERROR,
        &format!("{provider_name}: {message}"),
        None,
    )
}

/// `data.reason` on an error for a non-2xx response from the provider's API,
/// alongside the upstream `status`.
pub const ERROR_REASON_PROVIDER_HTTP_ERROR: &str = "provider_http_error";

/// An `ai_provider_error` for a non-2xx response from the provider's API,
/// with `data: {reason: "provider_http_error", status}`.
///
/// The JSON-RPC code is [`AI_PROVIDER_ERROR`]; `status` lets a client tell a
/// request that can't succeed (400, 401, 403, 404) from one worth retrying
/// (408, 429, 5xx).
pub fn ai_provider_http_error(provider_name: &str, message: &str, status: u16) -> JsonrpcError {
    let mut error = ai_provider_error(provider_name, message);
    error.data = Some(serde_json::json!({
        "reason": ERROR_REASON_PROVIDER_HTTP_ERROR,
        "status": status,
    }));
    error
}

// -- Helpers ------------------------------------------------------------------

/// Read a provider API key from the environment variable `name`.
///
/// Surrounding whitespace is trimmed, and an empty or whitespace-only value
/// counts as unset — otherwise `SECRET_*_API_KEY=` would report the provider
/// available and then fail every request with a 401.
pub fn read_api_key_env(name: &str) -> Option<String> {
    normalize_api_key(std::env::var(name).ok())
}

fn normalize_api_key(value: Option<String>) -> Option<String> {
    let value = value?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else if trimmed.len() == value.len() {
        Some(value)
    } else {
        Some(trimmed.to_owned())
    }
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "milliseconds since the epoch stay far below `u64::MAX`"
)]
fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A provider missing from the manager is a wiring fault: the caller gets
    /// the fixed message, and the log names the provider.
    #[test]
    fn a_missing_provider_is_logged_and_answers_the_fixed_message() {
        let log = fuz_testing::LogCapture::start();
        let error = ProviderManager::new()
            .require(ProviderName::Claude)
            .unwrap_err();
        assert_eq!(error.code, fuz_http::JsonrpcErrorCode::InternalError);
        assert_eq!(error.message, fuz_http::INTERNAL_ERROR_MESSAGE);
        assert_eq!(error.data, None);
        let events = log.events();
        assert_eq!(events.len(), 1, "{events:#?}");
        assert_eq!(events[0].level, tracing::Level::ERROR);
        assert_eq!(
            events[0].field("context"),
            Some("provider not found: claude")
        );
    }

    #[test]
    fn api_key_empty_or_whitespace_is_absent() {
        assert_eq!(normalize_api_key(None), None);
        assert_eq!(normalize_api_key(Some(String::new())), None);
        assert_eq!(normalize_api_key(Some("  \n\t".to_owned())), None);
    }

    #[test]
    fn api_key_is_trimmed() {
        assert_eq!(
            normalize_api_key(Some(" sk-abc\n".to_owned())).as_deref(),
            Some("sk-abc"),
        );
        assert_eq!(
            normalize_api_key(Some("sk-abc".to_owned())).as_deref(),
            Some("sk-abc"),
        );
    }

    #[test]
    fn available_serializes_to_flat_wire_shape() {
        let status = ProviderStatus::Available {
            name: ProviderName::Claude,
            checked_at: 42,
        };
        let value = serde_json::to_value(&status).unwrap();
        assert_eq!(
            value,
            serde_json::json!({"name": "claude", "available": true, "checked_at": 42}),
        );
    }

    /// Every provider failure is `-32020` / 502, the TS twin's
    /// `ai_provider_error`, never `internal_error` — the cross round-trip
    /// reads a 500 or -32603 as a crash.
    #[test]
    fn provider_errors_are_ai_provider_error_with_bad_gateway() {
        let needs_key = ai_provider_error("claude", PROVIDER_ERROR_NEEDS_API_KEY);
        assert_eq!(needs_key.code.as_i32(), -32020);
        assert_eq!(needs_key.message, "claude: needs API key");
        assert!(needs_key.data.is_none());
        assert_eq!(
            fuz_http::jsonrpc_error_code_to_http_status(needs_key.code),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(
            serde_json::to_value(&needs_key).unwrap(),
            serde_json::json!({"code": -32020, "message": "claude: needs API key"}),
        );

        let http = ai_provider_http_error("gemini", "model not found", 404);
        assert_eq!(http.code.as_i32(), -32020);
        assert_eq!(
            fuz_http::jsonrpc_error_code_to_http_status(http.code),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(
            http.data,
            Some(serde_json::json!({"reason": ERROR_REASON_PROVIDER_HTTP_ERROR, "status": 404})),
        );
    }

    #[test]
    fn unavailable_serializes_with_error() {
        let status = ProviderStatus::Unavailable {
            name: ProviderName::Claude,
            checked_at: 7,
            error: "needs API key".to_owned(),
        };
        let value = serde_json::to_value(&status).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "name": "claude",
                "available": false,
                "checked_at": 7,
                "error": "needs API key",
            }),
        );
    }
}
