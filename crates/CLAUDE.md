# zzz Rust Backend

zzz's backend, using axum. Serves the frontend (a prerendered static SPA) and
a single JSON-RPC 2.0 API over HTTP + WebSocket. AI providers are Anthropic,
OpenAI, and Gemini (all full).

**Workspace layout** (each crate in full: ../docs/backend.md § Crates):

- `zzz_server/` — library + the production daemon binary `zzzd`.
  `run_app(RunAppOptions)` in `src/lib.rs` owns the lifecycle over the
  spine's server toolkit (`fuz_actions::server`); `src/main.rs` is the thin
  production entry.
- `testing_zzz_server/` — the test binary `testing_zzzd`: fast argon2,
  `_testing_reset`, `_testing_drain_effects`, `_testing_db_invariants`,
  `_testing_flood_notifications`, `_testing_action_manifest`, and the
  readers and seam the spine's conformance suites drive
  (`_testing_credential_read`, `_testing_origin_check`,
  `_testing_shorten_credential_expiry`), default port
  4462 — the only binary that mounts a `_testing_*` action. **Never ships in a
  release** (`fuz_release`'s `testing_` filter and `cargo xtask
  check-release`).
- `xtask/` — `cargo xtask dev`, `dev-setup` / `prod-setup`, `install`, `check-release`,
  `ghostty-vt`; pure `std` + `fuz_audit`, marked `dev_only`.
- `zzz/` — the CLI: `cli/` (argument parsing, and a module per command in
  `cli/commands/` — `open`, `daemon`, `init`, `status`, `version`),
  `daemon_launch.rs`, `opener.rs`, `daemon_lifecycle.rs`, `procfs.rs`,
  `env_file.rs`, `error.rs`; its rules are ../docs/development.md § The
  `zzz` CLI.

The spine crates (`fuz_db`, `fuz_auth`, `fuz_http`, `fuz_realtime`,
`fuz_actions`) own auth, HTTP, realtime, the DB pool and migrations, and
the boot-compiled `ActionRegistry`. One `/api/rpc` + `/api/ws`
(`fuz_actions::create_rpc_router` / `register_action_ws_with_options`)
serves all dispatch:

- **zzz's specs** come from `zzz_action_specs/` (core, project, filesystem,
  media, job, terminal, provider, workspace), their handlers in `handlers/`, which
  also holds `App` state and a `broadcast` shim over `App.realtime`.
- **fuz_auth's standard bundle** comes from fuz_actions'
  `auth_adapter::build_auth_spec_set`: account self-service, admin
  revocation and management, `app_settings_*`, and the `role_grant_*` /
  `role_grant_offer_*` flow with its notifications — live though zzz ships
  no UI for it (zzz's forms use the REST `/api/account/*` routes); the spine crates are its source of truth.
- **Protocol specs**: `fuz_actions::PROTOCOL_ACTION_SPECS` (`heartbeat`,
  `peer/ping`; `cancel` is a client notification the WS read loop handles,
  not a spec).
- No `_testing_*` spec: `zzzd` answers `method_not_found` for every one,
  whatever its environment (`zzz_server/tests/zzzd_testing_actions.rs`).

Outside the registry: the admin audit-log SSE stream
(`fuz_realtime::audit_stream_router`) and zzz's file byte routes
(`file_bytes.rs`).

RPC methods zzz mounts — its own, which its UI calls: `ping`,
`session_load`, `project_*`, `repo_focus`, `repo_unfocus`, `repo_files`,
`diskfile_*`, `directory_create`, `media_finalize`,
`transcription_create`, `job_cancel`, `terminal_*`,
`provider_load_status`, `completion_create`, `workspace_load`,
`workspace_save`. The spine's are whatever `build_auth_spec_set` returns
(account sessions and tokens, account and admin management, the audit
log, invites, `app_settings_*`, the role-grant offers), plus the protocol
pair above; `action_manifest.cross.test.ts` holds the mounted set to the
TS specs.

Underneath: PostgreSQL via `tokio-postgres` / `deadpool-postgres`; local
tools (`ffmpeg`, whisper.cpp) as subprocesses behind an in-memory job
queue; file watching with `notify`; the providers over `reqwest` with
manual SSE parsing.

## Prerequisites

The sibling [fuz](https://github.com/fuzdev/fuz),
[fuz_repos](https://github.com/fuzdev/fuz_repos), and
[pglet](https://github.com/fuzdev/pglet) workspaces must be checked out
alongside this repo:

```
~/dev/zzz/                  (this repo)
~/dev/fuz/                  (path deps: fuz_sys, fuz_pty, the spine crates — fuz_db, fuz_auth, fuz_http, fuz_realtime, fuz_actions — plus fuz_testing for the test binary and fuz_audit for xtask)
~/dev/fuz_repos/            (path deps: fuz_repos for registry discovery, parsing, and repo status, fuz_git, its git runner)
~/dev/pglet/                (fuz_testing's path dep: pglet_server, the engine its DB fixture runs in-process and the cross-backend harness spawns)
```

If a path dep is missing, `cargo build` will fail with
`failed to read .../crates/{crate}/Cargo.toml`.

**PostgreSQL** is required. Create the development and manual-test databases
(the cross-backend suites need none: their harness provisions its own):

```bash
createdb zzz_dev             # development (`cargo xtask dev`)
createdb zzz                 # the `zzz` CLI's daemon
createdb zzz_test            # manual testing_zzzd runs
```

## Build and Run

```bash
cargo build --workspace
cargo clippy -p zzz_server        # workspace lints: pedantic + nursery
cargo clippy --workspace --all-targets -- -D warnings   # the lint gate: whole workspace, tests included
cargo test --workspace
FUZ_TEST_POSTGRES_URL=postgres://localhost/postgres cargo test -p zzz_server -- --include-ignored --skip filer::   # the PostgreSQL leg
cargo doc --workspace --no-deps --document-private-items   # the doc-link gate (pass = exit code)
cargo xtask check-release         # audit: no production binary depends on fuz_testing / fuz_audit

# Run (requires DATABASE_URL, SECRET_FUZ_COOKIE_KEYS, and FUZ_ALLOWED_ORIGINS)
DATABASE_URL=postgres://localhost/zzz_dev \
SECRET_FUZ_COOKIE_KEYS=dev-only-not-for-production-use-000 \
FUZ_ALLOWED_ORIGINS='http://localhost:4460' \
./target/debug/zzzd --port 4460

# Test binary (cross-process integration tests — fast argon2)
DATABASE_URL=postgres://localhost/zzz_test \
SECRET_FUZ_COOKIE_KEYS=dev-only-not-for-production-use-000 \
FUZ_ALLOWED_ORIGINS='http://localhost:*' \
FUZ_ALLOW_ORIGIN_WILDCARDS=true \
./target/debug/testing_zzzd

# Quick smoke test
curl http://localhost:4460/health
curl -X POST http://localhost:4460/api/rpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":"1","method":"ping"}'
# → {"jsonrpc":"2.0","id":"1","result":{"ping_id":"1"}}
```

`zzzd` reads its config from its command line (`--port`, `--static-dir`,
which win over `ZZZ_PORT` / `ZZZ_STATIC_DIR`; or `db-status`) and its
process environment, and refuses to boot on anything it can't read as
meant — an unknown flag, a blank required variable, a malformed origin, a
root the rules refuse — rather than falling back. Every variable and its
rules: ../docs/development.md § Environment Variables. How each is parsed
and checked, and the exit codes: ../docs/backend.md § Boot and
configuration.

## Gates and censuses

The Rust gates are `cargo fmt --check` on zzz's crates, the clippy line
above, `cargo test --workspace`, the PostgreSQL leg, the doc-link gate, and
`cargo xtask check-release`; the GitHub check workflow's `rust` job runs them
over sibling `fuz`, `fuz_repos`, and `pglet` checkouts.

**The PostgreSQL leg** runs every database test again on a real server, each
in a database it creates and drops through `FUZ_TEST_POSTGRES_URL` (a role
with `CREATEDB`), with the `#[ignore = "postgres-only: …"]` ones that a
plain `cargo test` skips. It skips the filer's tests, which open no
database. The workflow names its crates by hand: a crate that gains database
tests joins its `-p` list.

**The schema description** is such a test: `zzz_server/tests/schema_description.rs`
holds `zzz_server/schema_description.txt`, every table, constraint, and index
`zzzd`'s migrations make as PostgreSQL 18 renders them, to a fresh bootstrap.
After an intentional schema change, regenerate it and read the diff:

```bash
UPDATE_SCHEMA_DESCRIPTION=1 FUZ_TEST_POSTGRES_URL=postgres://localhost/postgres \
  cargo test -p zzz_server --test suite schema_description:: -- --ignored
```

**The doc-link gate** is the only command that checks doc links: rustdoc
lints fire under `cargo doc` alone, never `build`, `test`, or `clippy`. The
workspace `[workspace.lints.rustdoc]` table denies `broken_intra_doc_links`
(plus `invalid_html_tags`, `bare_urls`, `redundant_explicit_links`), so a
broken link is an `error` and the pass condition is the exit code. The docs
build with no warnings: a doc comment names a private item as plain code
rather than linking it, since rustdoc's `private_intra_doc_links` (left at
warn) flags such links even with `--document-private-items` — they'd break
in the public-only docs. `--document-private-items` is still part of the
gate: without it rustdoc never reads the doc comments on private and
`pub(crate)` items, so their links go unchecked.

**The censuses** run the spine's shared checks (`fuz_testing`) over this
workspace, so a new spec or handler that breaks one fails `cargo test`:

- **Request reads** — the workspace `clippy.toml` disallows axum's lenient
  request readers (`Path`, `RawPathParams`, `Query`, `Form`) and
  `form_urlencoded::parse` / `Url::query_pairs`, as the spine's own does —
  a handler reads its query through `fuz_http::read_query_pairs` over
  `RawQuery` and its path params through `fuz_http::RouteParams`.
  `zzz_server/tests/request_reads_census.rs` runs the spine's census over
  this workspace — every `clippy.toml` carries those entries (a
  crate-level one replaces the root file), every in-source suppression of
  the disallow lints is listed — and holds the axum types' positive
  controls.
- **Rate limits** — `zzz_action_specs`'
  `the_mounted_specs_pass_the_rate_census` runs
  `fuz_testing::assert_rate_limit_census` over every spec `run_app` mounts
  (`build_mounted_specs`): each with side effects or callable without an
  account carries a rate class or an entry in `ZZZ_RATE_LIMIT_EXEMPTIONS`,
  with its reason. zzz's writes are exempt, by the same local-first
  posture as the permissive-credential census beside it, and the public
  `ping` takes the IP class. The `spine_suites` cross suite runs the same
  census over `testing_zzzd`'s live manifest, with the same table as its
  `rate_limit_exemptions`.
- **The pool** — `the_mounted_specs_pass_the_pool_census` runs
  `fuz_testing::assert_pool_census` over the same specs, on a pool of one
  client with a silent caller, and fails any that waits on a second client
  of the pool it captured before its first answer: a handler queries
  through `ctx.db`.
- **Id access** — `the_mounted_specs_pass_the_id_access_census` runs
  `fuz_testing::assert_id_access_census` over the same specs: every id
  field a spec takes declares how its access is checked (`with_id_access`;
  zzz's job and terminal ids are `own:account`). The TS twin runs in
  `src/test/id_access_census.test.ts` and the `spine_suites` cross suite,
  with the tables in `src/test/cross_backend/zzz_id_access_tables.ts`; the
  manifest parity test holds the two columns equal.
- **Id seeding** — `the_mounted_specs_pass_id_seeding` runs the spine's
  seeded-foreign runner over the same specs: each masked id field answers
  another world's row as it answers a nil id, and the owner's own
  otherwise. The worlds are `ZZZ_ID_SEEDERS` (a terminal world), with each
  method it can't seed in `ZZZ_ID_SEEDING_SKIPS` and its reason; the TS
  twin is `src/test/cross_backend/zzz_id_seeders.ts`, passed to the
  `spine_suites` cross suite as `id_seeders` / `id_seeding_skips`.

`zzz_server`'s own `#[cfg(test)]` unit tests sit beside the code they cover
(the provider modules, `filer/`, `pty_manager.rs`, `scoped_fs.rs`, …);
auth, origin, and trusted-proxy pure functions are unit-tested in the spine
crates (`fuz_auth`, `fuz_http`).

## Endpoints

- `/api/rpc` (GET) — JSON-RPC 2.0 (side-effect-free reads, query params)
- `/api/rpc` (POST) — JSON-RPC 2.0 (HTTP transport, auth-gated)
- `/api/account/bootstrap` (POST) — One-shot admin account creation
- `/api/account/signup` (POST) — Public account creation (invite-gated by
  default; `open_signup=true` opens)
- `/api/account/status` (GET) — Current account info or 401 + bootstrap status
- `/api/account/login` (POST) — Username/password login → session cookie
- `/api/account/logout` (POST) — Invalidate session, close its WS connections
- `/api/account/password` (POST) — Change password, revoke all sessions/tokens
- `/api/ws` (GET) — JSON-RPC 2.0 (WebSocket, cookie/bearer/daemon)
- `/api/admin/audit/stream` (GET) — Admin-gated audit-log SSE stream (`text/event-stream`)
- `/api/files/bytes?path=` (GET, HEAD) — a file's bytes, with single-range
  `Range` support; served as an allowlisted media type or as a download (see
  ../docs/backend.md § Design Decisions → File byte routes)
- `/api/files/bytes?path=` (POST) — create a file exclusively from the request body
- `/api/files/bytes?path=&offset=` (PATCH) — append the request body if the
  file is exactly `offset` bytes long. On every method the query is read
  strictly (`fuz_http::read_query_pairs`): an escape that doesn't decode is
  `400 invalid_query_params`, never a path with U+FFFD in it
- `/health` (GET) — Health check (`{"status":"ok"}`)
- `/*` (GET, HEAD) — the built frontend (if `--static-dir` /
  `ZZZ_STATIC_DIR`), the router's fallback behind every route above.
  `static_files.rs` resolves the exact file (directories never match), then
  the prerendered page (`{path}.html`, or `{path}index.html` for a trailing
  `/`), then the `200.html` SPA shell (`static_files::SPA_FALLBACK_FILE`,
  matching the adapter's `fallback` in `vite.config.ts`) — so
  `/projects?open=…`, reloads, deep links, and dynamic routes
  (`/chats/<id>`) all load. `/api`, `/health`, and paths below them never get
  the shell (an unknown `/api/foo` is the spine's JSON `route_not_found`
  404, an unknown `/health/x` its plain-text one —
  `fuz_actions::server::unmatched_route_response`), nor does a missing asset
  under `/_app/` or `/fuz_terminal/` (404 — a stale tab's chunk load fails
  instead of executing HTML, and a checkout that never built the terminal
  emulator module answers its fetch honestly); other methods get 405. Media
  types are `ServeDir`'s by extension, so `.wasm` is `application/wasm` (the
  browser compiles the module as it downloads; pinned by a `static_files.rs`
  test). `_app/immutable/` is served `Cache-Control: public, max-age=31536000,
  immutable`, everything else `no-cache`. Both path probes go through
  `ServeDir`, which percent-decodes the path and rejects `..` / root / prefix
  components; the shell is a fixed file (`ServeFile` ignores the request
  path). `ServeDir` follows symlinks inside the static dir, which is trusted
  operator content. A static dir without `200.html` logs a boot warning, and
  non-prerendered routes 404. Without a static dir (dev, where Vite serves the
  frontend) unmatched paths get the spine's unmatched-route 404

## Auth

zzz is single-operator: every session and every full-scope API token
effectively has the daemon OS user's powers — see
../docs/architecture.md § Security posture.

Cookie sessions (`__Host-zzz_session_<port>`, HMAC-signed with
`SECRET_FUZ_COOKIE_KEYS`), bearer API tokens, and bootstrap are spine
behaviors (`fuz_auth` / `fuz_http` / `fuz_realtime`) that `run_app`
composes — `zzz_server` owns none of that code. Per-action auth is checked
from the spec; the Origin, Host, and simple-request gates wrap the whole
router; revocation closes sockets after the transaction commits. The full
pipeline: ../docs/backend.md § Auth.

## Integration Tests

The `cross_backend_*` vitest projects run fuz_app's shared cross-process
suites plus zzz-specific suites against the spawned `testing_zzz_server`
binary over real HTTP + WebSocket, verifying its JSON-RPC / SSE responses
conform to the shared fuz_app contract. The tests live in
`src/test/cross_backend/` (TypeScript, not in the Rust crate).

Each suite file and what it pins: ../docs/backend.md § Integration test
suites.

Supporting files: `global_setup.ts` (vitest globalSetup:
`create_cross_backend_global_setup`, which builds `testing_zzzd` first and
opens each project's database), `zzz_backend_config.ts`
(per-project `BackendConfig` factories and the stated capabilities), and
`raw_request.ts` (a request sent with exactly the headers given — a chosen
`Host`, an upgrade). The over-cap cases send the request head alone through
fuz_app's `raw_http_send_head`, so the cap must refuse on the declared length.

```bash
npm run test:cross                                                        # Every rust project (rust, rust_proxy, rust_projects) — flag baked in
FUZ_TEST_CROSS_BACKEND=1 npx vitest run --project cross_backend_rust       # Single project (Rust binary)
FUZ_TEST_CROSS_BACKEND=1 npx vitest run --project cross_backend_rust_proxy # Single project (proxy variant; FUZ_TRUSTED_PROXIES=127.0.0.1, proxy.cross.test.ts only)
FUZ_TEST_CROSS_BACKEND=1 npx vitest run --project cross_backend_rust_projects # Single project (a fixture HOME for registries; project_registry.cross.test.ts only)
FUZ_TEST_CROSS_BACKEND=1 npx vitest run -t ping                            # Substring match on test name (vitest -t flag)
```

The `cross_backend_*` projects are gated behind `FUZ_TEST_CROSS_BACKEND=1`
in `vite.config.ts` so a bare `gro test` never spawns backends. The
`test:cross` package.json script (`npm run test:cross`) bakes the flag in;
set it manually only for the single-project `--project` runs.

The harness builds the test binary (the global setup's `cargo_binaries`;
`FUZ_TESTING_NO_REBUILD=1` skips it), writes a bootstrap token to a tmpdir,
spawns the built binary (`BackendConfig.start_command`), waits for health,
bootstraps an admin account via `POST /api/account/bootstrap`, then
provides the bootstrapped handle to test files, which read it with
`inject_backend_handle`. SIGTERM on globalSetup teardown leaves no
stranded ports. Each backend runs over a database of its own, empty at its
spawn and gone after its teardown, with `_testing_reset` clearing it between
tests (preserving the keeper row). By default that database is a
`pglet_server` built in this Cargo workspace (`PGLET_SERVER_BIN` names a
prebuilt one); with `FUZ_TEST_POSTGRES_URL` set to a PostgreSQL server and a
role with `CREATEDB`, it is a database `fuz_testing_zzz_<backend>` on that
server instead:

```bash
FUZ_TEST_POSTGRES_URL=postgres://postgres@localhost:5432/postgres npm run test:cross
```

A schema-parity snapshot gate exists as a fuz_app capability
(`query_schema_snapshot` + `assert_schema_snapshots_equal`) but isn't wired
into zzz's cross-backend projects.

## Module map

```
crates/zzz_server/src/
├── lib.rs            # `run_app(RunAppOptions)`: config, the spine core, registry compile, filers, routes, serve, teardown
├── main.rs           # thin production entry: parses the command line, constructs `Argon2idHasher`, calls `run_app`
├── git.rs            # the daemon's git runner over an allowlisted environment (`git_env`, `daemon_git`) and the boot check (`check_git` → `GitUsability`)
├── handlers/         # `App` state + the per-domain RPC handlers
│   ├── mod.rs        # `App`, the `broadcast` shim over `App.realtime`
│   ├── core.rs       # ping, session_load
│   ├── filesystem.rs # diskfile_read / update / create / delete / rename, directory_create; `scoped_fs_error`
│   ├── job.rs        # job_cancel
│   ├── media.rs      # media_finalize, transcription_create; `tool_error` (`ToolError` → JSON-RPC)
│   ├── project.rs    # project_list / open / close / status, repo_focus / unfocus / files; `lifecycle_error`, `focus_refusal_reason`
│   ├── provider.rs   # provider_load_status, completion_create
│   ├── terminal.rs   # terminal_create / data_send / resize / ack / close; the account-removal listener
│   └── workspace.rs  # workspace_load, workspace_save
├── zzz_action_specs/ # per-domain `ActionSpec` builders, a file per handlers file; `build_mounted_specs`
├── job_manager.rs    # jobs: long-running tool work, queued one at a time, owned by an account
├── origin_allowlist.rs # `FUZ_ALLOWED_ORIGINS` at boot, `ZZZ_BROWSER_GATES`
├── migrations.rs     # zzz's migration namespace (`zzz_workspace`), `ZZZ_COLUMN_PROJECTIONS`
├── media.rs          # media containers (by extension) and the `ffmpeg` runs over them (`remux`, `decode_speech`)
├── provider/         # AI providers: mod.rs (`Provider`, `ProviderManager`, `ProviderStatus`, `CompletionOptions`), anthropic.rs, openai.rs, gemini.rs, common.rs, sse.rs
├── file_bytes.rs     # the byte routes (`/api/files/bytes`): hand-written axum handlers with their own gates
├── file_trust.rs     # whether discovered config is the daemon user's alone to write (`TrustedOwner`)
├── filer/            # the file index + watcher (../docs/projects.md § Filer)
│   ├── mod.rs        # module docs (the filer's design), the indexing limits, the wire types (`SerializableDisknode`, `IgnoredPaths`, `WatchStatus`)
│   ├── core.rs       # `Filer`, `FilerConfig`, `FilerDepth`, `start_filer`, the `FilerIgnoredChange` hook and its publisher
│   ├── index.rs      # `FileStat` and its racily-clean rule (`reusable_stat`, `is_unchanged`), disknodes, `apply_subtree`
│   ├── watches.rs    # `DirWatches` (per-directory watches, degraded mode), `classify_event`
│   ├── ignore.rs     # `IgnoreRule`, `SharedRule`, the git calls (`GitRoot`), nested repos
│   ├── walk.rs       # the blocking walk and scans (`walk_blocking`, `scan_directory`, `scan_file`, `DirScan`), the orphaned-staging-file sweep
│   ├── event_loop.rs # `FilerState`, `filer_event_loop`: vetting, re-prunes, the debounce, `flush_ready`, `filer_change_notification`
│   ├── snapshot.rs   # `SnapshotFiles`: a snapshot reply's files on the wire
│   ├── manager.rs    # `FilerManager`: lifetimes (permanent / project), depths, dedup of concurrent starts
│   └── git_rule_tests.rs, test_support.rs # `#[cfg(test)]`
├── project_manager.rs # the open projects and the one path that changes them (`ProjectManager::commit`)
├── project.rs        # resolving an opened path to its project (`resolve_project`, `Fallback`, `ProjectError` / `EntryRefusal`)
├── pty_manager.rs    # PTY terminals: one task per terminal, output paced by acks; `terminal_env`
├── repo_status.rs    # git status of open registries' entries and checkout projects (`RepoStatusManager`)
├── root_policy.rs    # which directories can be roots (`RootPolicy`)
├── scoped_fs.rs      # the scoped filesystem: roots, protected directories, atomic writes, exclusive create, append
├── router.rs         # the served router: capped route groups behind the host, origin, and simple-request gates
├── static_files.rs   # the built-frontend fallback: exact file → prerendered page → `200.html`
├── tool.rs           # local tools run as subprocesses (`resolve_tool`, `Tools`, `run_tool`, `run_tool_lines`)
├── transcription/    # speech to timed text: mod.rs (`run_transcription`, the `Transcript` sidecar), whisper_cpp.rs
├── workspace_queries.rs # `zzz_workspace` queries
└── utf8_stream.rs    # incremental UTF-8 decoder (split sequences held back, invalid bytes → U+FFFD) shared by provider SSE and PTY output
```

**Handlers.** A handler is `(Value, NoDbActionContext<'_>, Arc<App>)` — a
no-db spec, which holds no pooled connection — or takes `ActionContext<'_>`
when it queries (the workspace handlers) or returns a
`fuz_actions::ActionOutput` (`session_load`, `project_open`, `repo_focus`,
`repo_files`, `diskfile_read`). Each is registered by its domain's
`zzz_action_specs::build_*_specs`, which captures `Arc<App>`;
`build_mounted_specs` (protocol, the spine's auth set, zzz's own) feeds
`run_app`'s `fuz_actions::server::assemble_action_registry`. Every handler
decodes `params` strictly (../docs/backend.md § Design Decisions → Strict
inputs).

## Internals

../docs/backend.md has the rest:

- § Crates — each crate in full: `run_app`'s options, the test binary's
  actions, xtask's commands, the CLI's modules
- § Boot and configuration — the command line, each env check, exit codes
- § Auth — the pipeline, per-action auth, the browser gates, revocation
- § App state and dispatch — `App`, what the spine owns, audit emission,
  the auth cleanup
- § Integration test suites — each cross-process suite and what it pins
- § Known Issues — the wire's limits (message cap, outbound queue, receive
  timeout), signup, rate limiting, the audit stream, the filer's internals
- § Design Decisions — DB, Credentials, Large responses, Strict inputs,
  Filesystem errors, Atomic writes, Text reads, File byte routes, Local
  tools, `ffmpeg` never gets a path, `media_finalize`, Jobs,
  Transcription, Repo status, Dispatch is async, The lifecycle rev,
  Ignored paths in the commit, `parking_lot::RwLock`, PTY terminals,
  Provider system, Dispatcher transaction wrap

## What's Next

- Codegen from the TS specs (the action input/output types), so the Rust
  handlers' wire types can't drift from `action_specs.ts` — today the
  cross-backend `spec_schemas` and `action_manifest` suites catch drift
  after the fact.
