# zzz Rust Backend

zzz's backend, using axum. Serves the frontend (a prerendered static SPA) and
a single JSON-RPC 2.0 API over HTTP + WebSocket.

**Workspace layout** (each crate in full: ../docs/backend.md § Crates):

- `zzz_server/` — library + the production daemon binary `zzzd`.
  `run_app(RunAppOptions)` in `src/lib.rs` owns the lifecycle over the
  spine's server toolkit (`fuz_actions::server`); `src/main.rs` is the thin
  production entry.
- `testing_zzz_server/` — the test binary `testing_zzzd`, the only binary
  that mounts a `_testing_*` action. **Never ships in a release**
  (`fuz_release`'s `testing_` filter and `cargo xtask check-release`).
- `xtask/` — `cargo xtask dev`, `dev-setup` / `prod-setup`, `install`, `check-release`,
  `ghostty-vt`; `std` + `fuz_audit` + `fuz_sys`, marked `dev_only`.
- `zzz/` — the CLI; its rules are ../docs/development.md § The `zzz` CLI, its
  modules ../docs/backend.md § Crates.

The spine crates (`fuz_db`, `fuz_auth`, `fuz_http`, `fuz_realtime`,
`fuz_actions`) own auth, HTTP, realtime, the DB pool and migrations, and
the boot-compiled `ActionRegistry`. One `/api/rpc` + `/api/ws`
(`fuz_actions::rpc_router` / `register_action_ws_with_options`)
serves all dispatch:

- **zzz's specs** come from `zzz_action_specs/`, their handlers in
  `handlers/`, which also holds `App` state and a `broadcast` shim over
  `App.realtime`.
- **fuz_auth's standard bundle** comes from fuz_actions'
  `AppBackend::auth_spec_set`: account self-service, admin
  revocation and management, `app_settings_*`, and the `role_grant_*` /
  `role_grant_offer_*` flow with its notifications — live though zzz ships
  no UI for it (zzz's forms use the REST `/api/account/*` routes); the spine
  crates are its source of truth.
- **Protocol specs**: `fuz_actions::protocol_action_specs` (`heartbeat`,
  `peer/ping`; `cancel` is a client notification the WS read loop handles,
  not a spec).
- No `_testing_*` spec: `zzzd` answers `method_not_found` for every one,
  whatever its environment (`zzz_server/tests/zzzd_testing_actions.rs`).

The handlers' wire types mirror `src/lib/action_specs.ts` by hand
(generating them is planned). The `action_manifest` cross suite holds the
mounted specs to the TS ones, and `spec_schemas` most of their payloads; no
`cargo` gate compares them.

Outside the registry: the admin audit-log SSE stream
(`fuz_realtime::audit_stream_router`) and zzz's file byte routes
(`file_bytes.rs`).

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

## Build and Run

```bash
cargo fmt -p zzz -p zzz_server -p testing_zzz_server -p xtask --check   # never `--all`, which reaches the sibling checkouts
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

# Test binary, run by hand (the cross-process suites start their own)
createdb zzz_test
DATABASE_URL=postgres://localhost/zzz_test \
SECRET_FUZ_COOKIE_KEYS=dev-only-not-for-production-use-000 \
FUZ_ALLOWED_ORIGINS='http://localhost:*' \
FUZ_ALLOW_ORIGIN_WILDCARDS=true \
./target/debug/testing_zzzd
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
lints fire under `cargo doc` alone, never `build`, `test`, or `clippy`.
The docs build with no warnings: a doc comment names a private item as
plain code rather than linking it, since rustdoc's `private_intra_doc_links` (left at
warn) flags such links even with `--document-private-items` — they'd break
in the public-only docs. `--document-private-items` is still part of the
gate: without it rustdoc never reads the doc comments on private and
`pub(crate)` items, so their links go unchecked.

**The censuses** run the spine's shared checks (`fuz_testing`) over this
workspace, so a new spec or handler that breaks one fails `cargo test` (the
first, `cargo clippy`):

- **Request reads** — the workspace `clippy.toml` disallows axum's lenient
  request readers (`Path`, `RawPathParams`, `Query`, `Form`) and
  `form_urlencoded::parse` / `Url::query_pairs`, as the spine's own does —
  a handler reads its query through `fuz_http::read_query_pairs` over
  `RawQuery` and its path params through `fuz_http::RouteParams`.
- **Rate limits** — `zzz_action_specs`'
  `the_mounted_specs_pass_the_rate_census` runs
  `fuz_testing::assert_rate_limit_census` over every spec `run_app` mounts
  (`build_mounted_specs`): each with side effects or callable without an
  account carries a rate class or an entry in `ZZZ_RATE_LIMIT_EXEMPTIONS`,
  with its reason. The `spine_suites` cross suite runs the same
  census over `testing_zzzd`'s live manifest, from a copy of the table kept
  by hand (`rate_limit_exemptions` in `spine_suites.cross.test.ts`): change
  both. `the_cross_suite_exempts_the_same_methods` fails when their methods
  differ, and doesn't compare the reasons.
- **The pool** — a handler queries through `ctx.db`, never through a pool it
  captured. `the_mounted_specs_pass_the_pool_census` runs
  `fuz_testing::assert_pool_census` over the same specs, on a pool of one
  client with a caller that never replies, and fails any spec that waits for
  a second client before it first answers.
- **Id access** — `the_mounted_specs_pass_the_id_access_census` runs
  `fuz_testing::assert_id_access_census` over the same specs: every id
  field a spec takes declares how its access is checked (`with_id_access`;
  zzz's job and terminal ids are `own:account`). The TS twin runs in
  `src/test/id_access_census.test.ts` and the `spine_suites` cross suite,
  with the tables in `src/test/cross_backend/zzz_id_access_tables.ts`; the
  `action_manifest` cross suite holds the Rust and TS declarations equal.
- **Find paging** — `the_mounted_specs_pass_the_find_paging_census` runs
  `fuz_testing::assert_find_paging_census` over the same specs: every
  `*_find` method declares how it pages. zzz's own are in `ZZZ_FIND_PAGING`,
  each with its shape and reason; the spine's are inherited.
- **Id seeding** — `the_mounted_specs_pass_id_seeding` runs the spine's
  seeded-foreign runner over the same specs: for each id field whose access
  kind hides rows from other callers (zzz's `own:account` ids do), a call
  naming another account's row must get the same answer as one naming a row
  that doesn't exist, and a call naming the caller's own row a different one.
  The rows come from `ZZZ_ID_SEEDERS` (a live terminal), with each method it
  can't seed in `ZZZ_ID_SEEDING_SKIPS` and its reason; the TS
  twin is `src/test/cross_backend/zzz_id_seeders.ts`, passed to the
  `spine_suites` cross suite as `id_seeders` / `id_seeding_skips`.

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
- `/api/ws` (GET) — JSON-RPC 2.0 (WebSocket, cookie/bearer; a daemon token
  only on `testing_zzzd`)
- `/api/admin/audit/stream` (GET) — Admin-gated audit-log SSE stream (`text/event-stream`)
- `/api/files/bytes?path=` (GET, HEAD) — a file's bytes, with single-range
  `Range` support; served as an allowlisted media type or as a download (see
  ../docs/backend.md § Design Decisions → File byte routes)
- `/api/files/bytes?path=` (POST) — create a file exclusively from the request body
- `/api/files/bytes?path=&offset=` (PATCH) — append the request body if the
  file is exactly `offset` bytes long
- `/health` (GET) — Health check (`{"status":"ok"}`)
- `/*` (GET, HEAD) — the built frontend (if `--static-dir` /
  `ZZZ_STATIC_DIR`), the router's fallback behind every route above;
  what gets the SPA shell and what gets a 404 is `static_files.rs`'s module doc

## Auth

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
suites. Which local tools they need: ../docs/development.md § Testing.

```bash
npm run test:cross                                                        # Every rust project (rust, rust_proxy, rust_projects) — flag baked in
FUZ_TEST_CROSS_BACKEND=1 npx vitest run --project cross_backend_rust       # Single project (Rust binary)
FUZ_TEST_CROSS_BACKEND=1 npx vitest run --project cross_backend_rust_proxy # Single project (proxy variant; FUZ_TRUSTED_PROXIES=127.0.0.1, proxy.cross.test.ts only)
FUZ_TEST_CROSS_BACKEND=1 npx vitest run --project cross_backend_rust_projects # Single project (a fixture HOME for registries; project_registry.cross.test.ts only)
FUZ_TEST_POSTGRES_URL=postgres://postgres@localhost:5432/postgres npm run test:cross
```

The `cross_backend_*` projects are gated behind `FUZ_TEST_CROSS_BACKEND=1`
in `vite.config.ts` so a bare `gro test` never spawns backends.

The harness builds the test binary first (`FUZ_TESTING_NO_REBUILD=1` skips
it). Each backend runs over a database of its own, empty at its spawn and
gone after its teardown, with `_testing_reset` clearing it between tests
(preserving the keeper row). By default that database is a `pglet_server`
built in this Cargo workspace (`PGLET_SERVER_BIN` names a prebuilt one); with `FUZ_TEST_POSTGRES_URL` set to a PostgreSQL server and a
role with `CREATEDB`, it is a database `fuz_testing_zzz_<backend>` on that
server instead.

## Module map

```
crates/zzz_server/src/
├── lib.rs            # `run_app(RunAppOptions)`: config, the spine core, registry compile, filers, routes, serve, teardown
├── main.rs           # thin production entry: parses the command line, constructs `Argon2idHasher`, calls `run_app`
├── git.rs            # the daemon's git runner over an allowlisted environment (`git_env`, `daemon_git`) and the boot check
├── handlers/         # `App` state + the per-domain RPC handlers
│   ├── mod.rs        # `App`, the `broadcast` shim over `App.realtime`
│   ├── core.rs       # ping, session_load
│   ├── filesystem.rs # diskfile_read / update / create / delete / rename, directory_create; `scoped_fs_error`
│   ├── job.rs        # job_cancel
│   ├── media.rs      # media_finalize, transcription_create; `tool_error` (`ToolError` → JSON-RPC)
│   ├── project.rs    # project_find / open / close / status, repo_focus / unfocus / files
│   ├── provider.rs   # provider_load_status, completion_create
│   ├── terminal.rs   # terminal_create / data_send / resize / ack / close; the account-removal listener
│   └── workspace.rs  # workspace_load, workspace_save
├── zzz_action_specs/ # per-domain `ActionSpec` builders, a file per handlers file; `build_mounted_specs`
├── job_manager.rs    # jobs: long-running tool work, queued one at a time, owned by an account
├── origin_allowlist.rs # `FUZ_ALLOWED_ORIGINS` at boot, `ZZZ_BROWSER_GATES`
├── migrations.rs     # zzz's migration namespace (`zzz_workspace`), `ZZZ_COLUMN_PROJECTIONS`
├── media.rs          # media containers (by extension) and the `ffmpeg` runs over them (`remux`, `decode_speech`)
├── provider/         # AI providers
├── file_bytes.rs     # the byte routes (`/api/files/bytes`): hand-written axum handlers with their own gates
├── file_trust.rs     # whether discovered config is the daemon user's alone to write (`TrustedOwner`)
├── filer/            # the file index + watcher (../docs/projects.md § Filer)
│   ├── mod.rs        # module docs (the filer's design), the indexing limits, the wire types
│   ├── core.rs       # `Filer`, `FilerConfig`, `FilerDepth`, `start_filer`
│   ├── index.rs      # `FileStat` and its racily-clean rule
│   ├── watches.rs    # `DirWatches` (per-directory watches, degraded mode), `classify_event`
│   ├── ignore.rs     # `IgnoreRule`, `SharedRule`, the git calls (`GitRoot`), nested repos
│   ├── walk.rs       # the blocking walk and scans
│   ├── event_loop.rs # `FilerState`, `filer_event_loop`: vetting, re-prunes, the debounce
│   ├── snapshot.rs   # `SnapshotFiles`: a snapshot reply's files on the wire
│   ├── manager.rs    # `FilerManager`: lifetimes (permanent / project), depths, dedup of concurrent starts
│   └── git_rule_tests.rs, test_support.rs # `#[cfg(test)]`
├── project_manager.rs # the open projects and the one path that changes them (`ProjectManager::commit`)
├── project.rs        # resolving an opened path to its project
├── pty_manager.rs    # PTY terminals: one task per terminal, output paced by acks; `terminal_env`
├── repo_status.rs    # git status of open registries' entries and checkout projects (`RepoStatusManager`)
├── root_policy.rs    # which directories can be roots (`RootPolicy`)
├── scoped_fs.rs      # the scoped filesystem: roots, protected directories, atomic writes, exclusive create, append
├── router.rs         # the served router: capped route groups behind the host, origin, and simple-request gates
├── static_files.rs   # the built-frontend fallback: exact file → prerendered page → `200.html`
├── test_support.rs   # `#[cfg(test)]`: `TempDir`, a canonical `fuz_testing::TestDir`
├── tool.rs           # local tools run as subprocesses
├── transcription/    # speech to timed text
├── workspace_queries.rs # `zzz_workspace` queries
└── utf8_stream.rs    # incremental UTF-8 decoder (split sequences held back, invalid bytes → U+FFFD) shared by provider SSE and PTY output
```

## Internals

../docs/backend.md has the rest:

- § Crates — each crate in full: `run_app`'s options, the test binary's
  actions, xtask's commands, the CLI's modules
- § Boot and configuration — the command line, each env check, exit codes
- § Auth — the pipeline, per-action auth, the browser gates, revocation,
  signup
- § App state and dispatch — `App`, what the spine owns, audit emission and
  the audit stream, the auth cleanup
- § Known Issues — the wire's limits (message cap, outbound queue, receive
  timeout), rate limiting, the filer's internals
- § Design Decisions — DB, Credentials, Large responses, Strict inputs,
  Filesystem errors, Atomic writes, Text reads, File byte routes, Local
  tools, `ffmpeg` never gets a path, `media_finalize`, Jobs,
  Transcription, Repo status, Dispatch is async, The lifecycle rev,
  Ignored paths in the commit, `parking_lot::RwLock`, PTY terminals,
  Provider system, Dispatcher transaction wrap
