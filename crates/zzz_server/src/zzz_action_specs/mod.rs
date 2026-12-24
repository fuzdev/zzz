//! Per-domain `ActionSpec` builders for zzz's spine-backed dispatch.
//!
//! Each builder takes the consumer-side deps (`Arc<App>`) and produces a
//! `Vec<ActionSpec>`; `build_mounted_specs` joins them after the protocol
//! specs and the spine's auth set, for `run_app` to hand
//! `fuz_actions::server::assemble_action_registry`.
//!
//! Each builder registers the zzz-specific handlers in `crate::handlers::*`
//! (`core`, `project`, `filesystem`, `media`, `job`, `terminal`, `provider`,
//! `workspace`)
//! into the
//! `ActionRegistry`.

pub mod core;
pub mod filesystem;
pub mod job;
pub mod media;
pub mod project;
pub mod provider;
pub mod terminal;
pub mod workspace;

pub use core::build_core_specs;
pub use filesystem::build_filesystem_specs;
pub use job::build_job_specs;
pub use media::build_media_specs;
pub use project::build_project_specs;
pub use provider::build_provider_specs;
pub use terminal::build_terminal_specs;
pub use workspace::build_workspace_specs;

/// Every production zzz-owned [`ActionSpec`](fuz_actions::ActionSpec), in
/// registry-composition order.
///
/// The aggregation point `run_app` folds into `ActionRegistry::compile` after
/// the protocol + `fuz_auth` adapter sets. No `_testing_*` spec is here: those
/// are the `testing_zzzd` binary's, mounted through its
/// `extra_action_specs_factory`.
///
/// Exists so the permissive-surface census below sees the whole owned surface
/// structurally — a new domain builder wired here is censused automatically
/// rather than needing the test to be remembered.
///
/// Every one but the public `ping` is **account-grain** (`account: required`,
/// `actor: none`, [`fuz_auth::AuthSpec::account_grain`]), like its TS spec in
/// `src/lib/action_specs.ts`: zzz's domain belongs to the account — terminals
/// and jobs are owned by it, and no handler reads an actor. The census below
/// holds the rule; the `action_manifest` cross suite holds each spec to its
/// TS twin.
pub fn build_zzz_owned_specs(
    app: &std::sync::Arc<crate::handlers::App>,
) -> Vec<fuz_actions::ActionSpec> {
    let mut specs = build_core_specs(std::sync::Arc::clone(app));
    specs.extend(build_project_specs(std::sync::Arc::clone(app)));
    specs.extend(build_filesystem_specs(std::sync::Arc::clone(app)));
    specs.extend(build_media_specs(std::sync::Arc::clone(app)));
    specs.extend(build_job_specs(std::sync::Arc::clone(app)));
    specs.extend(build_terminal_specs(std::sync::Arc::clone(app)));
    specs.extend(build_provider_specs(std::sync::Arc::clone(app)));
    specs.extend(build_workspace_specs(std::sync::Arc::clone(app)));
    specs
}

/// Every production spec `run_app` mounts, in registry-composition order.
///
/// The protocol specs (heartbeat + `peer/ping`), the spine's auth families
/// (account + admin + role-grant offer) over the builtin roles, then
/// [`build_zzz_owned_specs`]. `audit`, `connection_closer` and
/// `login_account_rate_limiter` are the backend's (`AppBackend::audit_emitter`,
/// `AppBackend::connection_closer`, `AppBackend::login_account_rate_limiter`).
/// The rate and pool censuses below run over this set.
pub fn build_mounted_specs(
    app: &std::sync::Arc<crate::handlers::App>,
    audit: std::sync::Arc<fuz_auth::AuditEmitter>,
    connection_closer: std::sync::Arc<dyn fuz_auth::ConnectionCloser>,
    login_account_rate_limiter: Option<std::sync::Arc<fuz_auth::RateLimiter>>,
) -> Vec<fuz_actions::ActionSpec> {
    let mut specs = fuz_actions::PROTOCOL_ACTION_SPECS();
    specs.extend(fuz_actions::auth_adapter::build_auth_spec_set(
        audit,
        connection_closer,
        std::sync::Arc::new(fuz_auth::AdminOfferAuthorize),
        std::sync::Arc::new(fuz_auth::RoleRegistry::default()),
        login_account_rate_limiter,
    ));
    specs.extend(build_zzz_owned_specs(app));
    specs
}

/// Why a zzz-owned write carries no rate class: the open posture the
/// permissive-credential census below records.
const LOCAL_WRITE_REASON: &str = "zzz is local-first on a loopback-fixed bind: any zzz credential carries the local user's authority, which a write budget would not narrow";

/// Why the terminal stream verbs carry none.
const TERMINAL_STREAM_REASON: &str = "a terminal's input, size and flow-control stream, sent per keystroke, resize event and output chunk: a per-account budget would stall a live terminal";

/// The rate census's exemptions: the zzz-owned writes with no rate class.
///
/// Each is `(method, reason)`. The `spine_suites` cross suite's
/// `rate_limit_exemptions` holds the same entries, so a change here changes
/// both. The public `ping` takes the IP class instead.
pub const ZZZ_RATE_LIMIT_EXEMPTIONS: &[(&str, &str)] = &[
    ("project_open", LOCAL_WRITE_REASON),
    ("project_close", LOCAL_WRITE_REASON),
    ("repo_focus", LOCAL_WRITE_REASON),
    ("repo_unfocus", LOCAL_WRITE_REASON),
    ("diskfile_update", LOCAL_WRITE_REASON),
    ("diskfile_create", LOCAL_WRITE_REASON),
    ("diskfile_delete", LOCAL_WRITE_REASON),
    ("diskfile_rename", LOCAL_WRITE_REASON),
    ("directory_create", LOCAL_WRITE_REASON),
    ("media_finalize", LOCAL_WRITE_REASON),
    ("transcription_create", LOCAL_WRITE_REASON),
    ("job_cancel", LOCAL_WRITE_REASON),
    ("terminal_create", LOCAL_WRITE_REASON),
    ("terminal_data_send", TERMINAL_STREAM_REASON),
    ("terminal_resize", TERMINAL_STREAM_REASON),
    ("terminal_ack", TERMINAL_STREAM_REASON),
    ("terminal_close", LOCAL_WRITE_REASON),
    ("completion_create", LOCAL_WRITE_REASON),
    ("workspace_save", LOCAL_WRITE_REASON),
];

/// The permissive-credential census — zzz's half of the spine's
/// `Any`-credential surface, readable in one place (the counterpart of
/// `fuz_auth::action_auth::any_credential_surface`, the `fuz_cell_actions`
/// census, and the other spine servers' censuses).
///
/// The whole set is `CredentialGate::Any` today, deliberately. Many of these
/// specs are machine-capability *mutations* — `diskfile_update`,
/// `diskfile_create`, `diskfile_delete`, `directory_create`, the
/// `terminal_*` verbs, `project_open` / `project_close`, `repo_focus` /
/// `repo_unfocus`, and `completion_create` — and they
/// are the largest permissive surface in the ecosystem. That is a recorded
/// **open posture**, not an omission: zzz is a local-first garage on a
/// loopback-fixed bind where "any zzz credential carries local-user authority"
/// is defensible, and every one of these actions is already within the reach
/// of any process running as the same uid. Narrowing them is a posture change
/// that needs an explicit decision — revisit if zzz grows a second account, a
/// reverse proxy, or the agent/MCP integration.
///
/// This test exists so that stays a *statement* rather than an omission — a
/// narrowing shows up as a diff against an exact (empty) list.
///
/// Beside it, the grain census: every spec zzz registers, the test-only ones
/// included, is public or account-grain ([`build_zzz_owned_specs`]).
#[cfg(test)]
mod any_credential_surface {
    use std::sync::Arc;

    /// Inert handles: a lazy pool that never connects, an empty scoped-FS
    /// allowlist, no providers configured, and a registry with no sockets.
    fn inert_app() -> Arc<crate::handlers::App> {
        let pool = fuz_db::create_pool(
            "postgres://localhost:1/census_unused",
            &fuz_db::PoolOptions::default(),
        )
        .expect("a lazy pool builds without connecting");
        Arc::new(crate::handlers::App::new(
            pool,
            crate::scoped_fs::ScopedFs::without_roots(),
            String::new(),
            vec![],
            crate::provider::ProviderManager::new(),
            Arc::new(fuz_realtime::ConnectionRegistry::new()),
        ))
    }

    /// The registry's boot-time invariants hold over every spec `run_app`
    /// mounts (`build_mounted_specs`: protocol, the spine's auth set, zzz's
    /// own), so a spec the registry refuses, or a method two of them share,
    /// fails here rather than at server boot.
    #[test]
    fn the_mounted_specs_compile_into_a_registry() {
        let app = inert_app();
        let specs = super::build_mounted_specs(
            &app,
            Arc::new(fuz_auth::AuditEmitter::new(
                fuz_testing::unreachable_pool(),
                Arc::default(),
            )),
            Arc::new(fuz_auth::NoopConnectionCloser),
            None,
        );
        let count = specs.len();
        let registry = fuz_actions::ActionRegistry::compile(specs)
            .unwrap_or_else(|e| panic!("the zzz spec set must compile: {e}"));
        assert_eq!(registry.len(), count);
    }

    /// The rate census over every spec `run_app` mounts: each with side
    /// effects or callable without an account carries a rate class or an
    /// entry in [`super::ZZZ_RATE_LIMIT_EXEMPTIONS`].
    #[test]
    fn the_mounted_specs_pass_the_rate_census() {
        let app = inert_app();
        let specs = super::build_mounted_specs(
            &app,
            Arc::new(fuz_auth::AuditEmitter::new(
                fuz_testing::unreachable_pool(),
                Arc::default(),
            )),
            Arc::new(fuz_auth::NoopConnectionCloser),
            None,
        );
        fuz_testing::assert_rate_limit_census(&specs, super::ZZZ_RATE_LIMIT_EXEMPTIONS);
    }

    /// The cross suite holds its own copy of the exemptions, and runs nightly.
    #[test]
    fn the_cross_suite_exempts_the_same_methods() {
        let suite = include_str!("../../../../src/test/cross_backend/spine_suites.cross.test.ts");
        let start = "const rate_limit_exemptions: Record<string, string> = {";
        let (_, rest) = suite.split_once(start).unwrap();
        let (entries, _) = rest.split_once("};").unwrap();
        let methods: Vec<&str> = entries
            .lines()
            .filter_map(|line| line.trim().split_once(':').map(|(method, _)| method))
            .collect();
        let ours: Vec<&str> = super::ZZZ_RATE_LIMIT_EXEMPTIONS
            .iter()
            .map(|&(method, _)| method)
            .collect();
        assert_eq!(methods, ours);
    }

    /// The id-access census over the same `build_mounted_specs`: every id
    /// field a spec takes declares how its access is checked. The TS
    /// in-process census holds the declared surface to the same rule, and the
    /// manifest parity test holds the two columns equal.
    #[test]
    fn the_mounted_specs_pass_the_id_access_census() {
        let app = inert_app();
        let specs = super::build_mounted_specs(
            &app,
            Arc::new(fuz_auth::AuditEmitter::new(
                fuz_testing::unreachable_pool(),
                Arc::default(),
            )),
            Arc::new(fuz_auth::NoopConnectionCloser),
            None,
        );
        fuz_testing::assert_id_access_census(&specs);
    }

    /// The pool census over the same `build_mounted_specs`, built over a
    /// backend whose pool holds one client: each spec answers with the
    /// dispatcher holding that client and its caller silent, so none waits on a
    /// second client of the pool it captured before its first answer.
    #[tokio::test]
    async fn the_mounted_specs_pass_the_pool_census() {
        let spec = crate::zzz_backend_spec(0);
        let db = fuz_testing::TestingDbOptions {
            suite: "zzz_pool_census",
            migrations: spec.migration_namespaces,
            setup_sql: None,
            engine: fuz_testing::TestEngine::Any,
        }
        .open()
        .await;
        let backend = fuz_testing::census_app_backend(&spec, &db);
        fuz_testing::assert_pool_census(
            &backend,
            |backend| {
                let app = Arc::new(crate::handlers::App::new(
                    backend.pool.clone(),
                    crate::scoped_fs::ScopedFs::without_roots(),
                    String::new(),
                    vec![],
                    crate::provider::ProviderManager::new(),
                    Arc::clone(&backend.realtime),
                ));
                super::build_mounted_specs(
                    &app,
                    Arc::clone(&backend.audit_emitter),
                    backend.connection_closer(),
                    None,
                )
            },
            &fuz_testing::PoolCensusOptions {
                exemptions: ZZZ_POOL_CENSUS_EXEMPTIONS,
                inputs: &pool_census_inputs(),
                unexercised: ZZZ_POOL_CENSUS_UNEXERCISED,
            },
        )
        .await;
    }

    /// zzz's own specs that wait on the pool's one client, `(method, reason)`.
    /// Empty: every one answers.
    const ZZZ_POOL_CENSUS_EXEMPTIONS: &[(&str, &str)] = &[];

    /// zzz's own specs the census calls no further than their input checks,
    /// `(method, reason)`.
    const ZZZ_POOL_CENSUS_UNEXERCISED: &[(&str, &str)] = &[
        (
            "terminal_create",
            "past its input checks it spawns a real process, which a census leaves alone",
        ),
        ("project_close", PROJECT_NOT_OPEN),
        ("repo_focus", PROJECT_NOT_OPEN),
        ("repo_unfocus", PROJECT_NOT_OPEN),
        ("repo_files", PROJECT_NOT_OPEN),
        ("project_status", PROJECT_NOT_OPEN),
    ];

    /// Why the project verbs stop short: each answers `project_not_open`
    /// (an `invalid_params`) until `project_open` has opened a real directory,
    /// and the census app has no filesystem root to open one under.
    const PROJECT_NOT_OPEN: &str =
        "answers project_not_open: the census app has no filesystem root to open a project under";

    /// The params that carry each zzz spec past its input checks. The app has
    /// no filesystem roots and no providers, and the ids name nothing, so each
    /// answers from its scope check, its lookup, or its provider registry. The
    /// spine's specs take `fuz_testing::SPINE_POOL_CENSUS_INPUTS`.
    fn pool_census_inputs() -> Vec<(&'static str, serde_json::Value)> {
        use serde_json::json;
        const ABSENT_ID: &str = "00000000-0000-4000-8000-000000000000";
        let path = "/pool_census/absent";
        // a media extension, so the media verbs reach their scope check
        let audio = "/pool_census/absent.wav";
        vec![
            ("project_open", json!({"path": path})),
            ("diskfile_read", json!({"path": path})),
            ("diskfile_update", json!({"path": path, "content": ""})),
            ("diskfile_create", json!({"path": path, "content": ""})),
            ("diskfile_delete", json!({"path": path})),
            ("diskfile_rename", json!({"path": path, "name": "renamed"})),
            ("directory_create", json!({"path": path})),
            ("media_finalize", json!({"path": audio})),
            ("transcription_create", json!({"path": audio})),
            ("job_cancel", json!({"job_id": ABSENT_ID})),
            // a relative cwd stops it at its input checks (its unexercised
            // entry): with no command, `{}` would start the user's shell
            ("terminal_create", json!({"cwd": "pool_census"})),
            (
                "terminal_data_send",
                json!({"terminal_id": ABSENT_ID, "data": ""}),
            ),
            (
                "terminal_resize",
                json!({"terminal_id": ABSENT_ID, "cols": 80, "rows": 24}),
            ),
            (
                "terminal_ack",
                json!({"terminal_id": ABSENT_ID, "bytes": 0}),
            ),
            ("terminal_close", json!({"terminal_id": ABSENT_ID})),
            (
                "provider_load_status",
                json!({"provider_name": "claude", "reload": false}),
            ),
            (
                "completion_create",
                json!({"completion_request": {
                    "provider_name": "claude",
                    "model": "pool_census",
                    "prompt": "pool census",
                }}),
            ),
            ("workspace_load", json!({"root": null})),
            (
                "workspace_save",
                json!({"root": null, "version": 1, "data": {}}),
            ),
        ]
    }

    #[test]
    fn every_zzz_owned_spec_admits_any_credential() {
        let app = inert_app();

        let specs = super::build_zzz_owned_specs(&app);
        assert!(!specs.is_empty(), "the census must see the owned surface");

        let gated: Vec<&str> = specs
            .iter()
            .filter(|s| !s.auth.credentials.is_any())
            .map(|s| s.method)
            .collect();
        assert!(
            gated.is_empty(),
            "zzz-owned specs are all Any by decision — record a narrowing of {gated:?} here",
        );
    }

    #[test]
    fn every_zzz_owned_spec_is_public_or_account_grain() {
        let app = inert_app();

        let specs = super::build_zzz_owned_specs(&app);
        let off_grain: Vec<&str> = specs
            .iter()
            .filter(|s| {
                !s.auth.is_public()
                    && (s.auth.account != fuz_auth::AuthAxis::Required
                        || s.auth.actor != fuz_auth::AuthAxis::None)
            })
            .map(|s| s.method)
            .collect();
        assert!(
            off_grain.is_empty(),
            "zzz-owned specs are public or account-grain, like their TS specs: {off_grain:?}",
        );
    }

    /// A fresh account with a live `cat` terminal it spawned.
    fn terminal_world<'c>(
        ctx: &'c fuz_testing::IdSeedingContext<'c>,
    ) -> std::pin::Pin<Box<dyn Future<Output = fuz_testing::IdSeededWorld> + Send + 'c>> {
        Box::pin(async move {
            let owner = ctx.account("seeded_terminal", &[]).await;
            let created = ctx
                .call(
                    &owner,
                    "terminal_create",
                    serde_json::json!({"command": "cat", "args": []}),
                )
                .await;
            let terminal_id = created["terminal_id"]
                .as_str()
                .expect("terminal_create names its terminal")
                .to_owned();
            fuz_testing::IdSeededWorld {
                owner,
                rows: std::iter::once(("terminal_id", terminal_id)).collect(),
            }
        })
    }

    macro_rules! terminal {
        ($extra:tt) => {
            fuz_testing::IdSeeder::new(terminal_world, |w| {
                let mut params = serde_json::json!($extra);
                params["terminal_id"] = serde_json::json!(w.row("terminal_id"));
                vec![params]
            })
        };
    }

    /// zzz's own masked methods, each over a terminal world. Twin of
    /// `src/test/cross_backend/zzz_id_seeders.ts`.
    const ZZZ_ID_SEEDERS: &[(&str, fuz_testing::IdSeeder)] = &[
        ("terminal_data_send", terminal!({"data": "seeded\n"})),
        ("terminal_resize", terminal!({"cols": 100, "rows": 30})),
        ("terminal_ack", terminal!({"bytes": 1})),
        ("terminal_close", terminal!({})),
    ];

    /// zzz's masked methods with no seeder, each with why.
    const ZZZ_ID_SEEDING_SKIPS: &[(&str, &str)] = &[(
        "job_cancel",
        "a job is a transcription, which needs ffmpeg, whisper-cli and a model a test does not assume",
    )];

    /// The spine's seeded-foreign runner over the same `build_mounted_specs`,
    /// on the pool census's backend: each masked id field answers another
    /// world's row as it answers a nil id, and the owner's own otherwise.
    #[tokio::test]
    async fn the_mounted_specs_pass_id_seeding() {
        let spec = crate::zzz_backend_spec(0);
        let db = fuz_testing::TestingDbOptions {
            suite: "zzz_id_seeding",
            migrations: spec.migration_namespaces,
            setup_sql: None,
            engine: fuz_testing::TestEngine::Any,
        }
        .open()
        .await;
        let backend = fuz_testing::census_app_backend(&spec, &db);
        fuz_testing::assert_id_seeding(
            &backend,
            |backend| {
                let app = Arc::new(crate::handlers::App::new(
                    backend.pool.clone(),
                    crate::scoped_fs::ScopedFs::without_roots(),
                    String::new(),
                    vec![],
                    crate::provider::ProviderManager::new(),
                    Arc::clone(&backend.realtime),
                ));
                super::build_mounted_specs(
                    &app,
                    Arc::clone(&backend.audit_emitter),
                    backend.connection_closer(),
                    None,
                )
            },
            &fuz_testing::IdSeedingOptions {
                seeders: ZZZ_ID_SEEDERS,
                skips: ZZZ_ID_SEEDING_SKIPS,
                overrides: &[],
            },
        )
        .await;
    }
}
