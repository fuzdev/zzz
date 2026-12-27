/**
 * Cross-process `BackendConfig` factories for zzz's cross-backend
 * integration suites.
 *
 * The Rust backends, each `testing_zzz_server` on the `/api/*` wire shape:
 *
 * - `rust_backend_config` — serves a static fixture dir
 *   (`STATIC_FIXTURE_FILES`) as its frontend.
 * - `rust_proxy_backend_config` — Rust variant with
 *   `FUZ_TRUSTED_PROXIES=127.0.0.1` for the proxy suite. Separate
 *   project because flipping that env mid-run isn't supported (Rust
 *   parses it once at boot).
 * - `rust_projects_backend_config` — a fixture `HOME`, for the registry suite.
 * - `rust_dev_origins_backend_config` — the dev env's origin allowlist and no
 *   frontend, for the one suite that spawns it.
 *
 * Each factory composes a small per-backend declaration against the
 * lifted upstream builder
 * (`make_default_rust_backend_config` in
 * `@fuzdev/fuz_app/testing/cross_backend/default_backend_configs.ts`).
 * The upstream builder owns the common shape — `/api/*` paths and the
 * bootstrap block keyed off `default_test_*` secrets. Per-backend factories only
 * declare what genuinely differs: zzz-specific env vars (`PUBLIC_ZZZ_*`,
 * `ZZZ_ROOTS_OUTSIDE_HOME`, `ZZZ_PORT`), the per-port session cookie name
 * (`zzz_session_cookie_name`), the Rust binary's preferred `RUST_LOG`
 * filter, and `FUZ_TRUSTED_PROXIES` (`,`, which trusts none, except in the
 * proxy variant).
 *
 * **Port assignments** — fixed-but-distinct, no collision with the
 * production daemon (zzz on `4460`, dev on `4461`):
 *
 * - Rust test binary → `4462` (matches `testing_zzz_server`'s
 *   `TESTING_DEFAULT_ADDR`)
 * - Rust+proxy test binary → `4463`
 * - Rust dev-origins test binary → `4464`
 *   (`rust_dev_origins_backend_config`, spawned by its one suite
 *   inside the `cross_backend_rust` project)
 * - Rust projects test binary → `4465` (`rust_projects_backend_config`,
 *   its fixture home for registries)
 *
 * Vitest projects spawn one backend each, so ports only need to not
 * collide cross-project, not cross-test.
 *
 * **Databases** — each factory takes the URL of a database of the backend's
 * own, empty at its spawn: the global setup provisions one per project
 * (`databases`), and `dev_origins.cross.test.ts` opens one for the backend
 * it spawns (`open_rust_test_database`). By default it is a `pglet_server`
 * built in zzz's Cargo workspace; under `FUZ_TEST_POSTGRES_URL` it is a
 * PostgreSQL database `fuz_testing_zzz_<name>` on that server. Separate
 * databases let vitest run the projects in parallel without one backend's
 * `bootstrap_lock` state reaching another.
 *
 * @module
 */

import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse_dotenv } from '@fuzdev/fuz_app/env/dotenv.ts';
import type { BackendConfig } from '@fuzdev/fuz_app/testing/cross_backend/backend_config.ts';
import {
	with_backend_log_allowances,
	type BackendLogAllowance
} from '@fuzdev/fuz_app/testing/cross_backend/backend_log.ts';
import type { ConsumerCapabilities } from '@fuzdev/fuz_app/testing/cross_backend/capabilities.ts';
import {
	resolve_cargo_binary_path,
	type CargoBinaryOptions
} from '@fuzdev/fuz_app/testing/cross_backend/cargo_binary.ts';
import {
	build_test_backend_paths,
	type TestBackendPaths
} from '@fuzdev/fuz_app/testing/cross_backend/build_test_backend_paths.ts';
import {
	make_default_rust_backend_config,
	rust_default_capabilities
} from '@fuzdev/fuz_app/testing/cross_backend/default_backend_configs.ts';
import {
	open_test_database,
	prepare_pglet_server_binary,
	type PgletServerBinaryOptions,
	type TestDatabase
} from '@fuzdev/fuz_app/testing/cross_backend/test_database.ts';
import { RUST_STANDARD_TESTING_BACKDOOR_METHODS } from '@fuzdev/fuz_app/testing/cross_backend/spine_surface_constants.ts';
import { FUZ_TEST_POSTGRES_URL_ENV } from '@fuzdev/fuz_app/testing/db.ts';
import { TEST_ORIGIN } from '@fuzdev/fuz_app/testing/test_origin.ts';

/**
 * The session cookie name `zzz_server` issues on `port` — twin of the Rust
 * `session_cookie_name_for_port` (`__Host-zzz_session_<port>`, so zzz daemons on
 * one host don't share a session cookie).
 */
export const zzz_session_cookie_name = (port: number): string => `__Host-zzz_session_${port}`;

/** The dev env template `cargo xtask dev-setup` copies to `.env.development`. */
const DEV_ENV_TEMPLATE_PATH = '.env.development.example';

/** The checkout's own dev env, where a developer names their local tools. */
const DEV_ENV_PATH = '.env.development';

/** The daemon's local-tool settings: `ffmpeg`, and whisper.cpp's binary and model. */
const LOCAL_TOOL_ENV_KEYS = ['ZZZ_FFMPEG_BIN', 'ZZZ_WHISPER_CPP_BIN', 'ZZZ_WHISPER_CPP_MODEL'];

/**
 * The local-tool settings a test backend runs with: each from the runner's
 * env, else from the checkout's `.env.development`, where the dev build reads
 * them (per machine, never committed), else unset. So a machine set up for
 * `cargo xtask dev` runs the tool-gated suites with no extra exports. On one
 * without them the suites' sentinels fail unless the skips are accepted.
 */
export const read_local_tool_env = (): Record<string, string> => {
	let dev_env: Record<string, string> = {};
	try {
		dev_env = parse_dotenv(readFileSync(DEV_ENV_PATH, 'utf8'));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
	}
	const env: Record<string, string> = {};
	for (const key of LOCAL_TOOL_ENV_KEYS) {
		const value = process.env[key] || dev_env[key];
		if (value) env[key] = value;
	}
	return env;
};

/**
 * The origin allowlist a dev checkout runs on: the `FUZ_ALLOWED_ORIGINS`
 * value of the dev env template, as written.
 */
export const read_dev_allowed_origins = (): string => {
	const lines = readFileSync(DEV_ENV_TEMPLATE_PATH, 'utf8').split('\n');
	const values = lines.flatMap((line) => /^FUZ_ALLOWED_ORIGINS=(.*)$/.exec(line)?.[1] ?? []);
	if (values.length !== 1 || !values[0]) {
		throw new Error(`${DEV_ENV_TEMPLATE_PATH} sets FUZ_ALLOWED_ORIGINS once`);
	}
	return values[0];
};

/**
 * Every mount flag `zzz_server` has, stated: `/api/ws` (`ws`), the
 * admin-gated audit stream `GET /api/admin/audit/stream`
 * (`fuz_realtime::audit_stream_router`, `sse`), and one action registry
 * serving `/api/rpc` and `/api/ws` with `protocol_action_specs` (`peer/ping`
 * on both, so an HTTP call refuses `peer_no_transport` — `peer_request`) and
 * `build_auth_spec_set` (the self-service account actions on the socket —
 * `ws_account_actions`). No cell, fact-serving or `/ready` mounts, and the
 * upgrade has no role gate. The proxy project runs
 * only `proxy.cross.test.ts`, so its flags are inert there but stay honest.
 */
const rust_capabilities: ConsumerCapabilities = {
	...rust_default_capabilities,
	ws: true,
	sse: true,
	peer_request: true,
	ws_account_actions: true,
	cell_crud: false,
	cell_relations: false,
	fact_serving: false,
	fact_serving_admin_hash: false,
	ready: false,
	ws_role_gated: false,
	// the `cross_backend_rust` backend, the one running the spine suites,
	// serves a built frontend (`ZZZ_STATIC_DIR`): an unrouted path outside
	// `/api` gets its SPA shell, not the spine's plain-text 404 (a backend
	// with no static dir answers the spine's); under `/api` it is the spine's
	// `route_not_found` either way (`static_files.rs`)
	spine_fallback: false,
	// the spine's backdoors `testing_zzzd` mounts, `fuz_testing`'s standard
	// set and every `_testing_*` action it has (`zzzd` mounts none); the suites needing another skip themselves,
	// naming it. Its `_testing_action_manifest` lists every spec mounted
	// before it, the spine's auth set and zzz's own
	// (`action_manifest.cross.test.ts`), and `_testing_flood_notifications`
	// is the spine's socket-flood primitive
	testing_backdoors: RUST_STANDARD_TESTING_BACKDOOR_METHODS
};

/**
 * The Rust test binary — `testing_zzzd` in the `testing_zzz_server` crate,
 * `dev` profile (wire-shape conformance with the fast argon2 hasher, so a
 * release build buys nothing). The global setup builds it before the spawn
 * (its `cargo_binaries` entry, with the `pglet_server`); the configs spawn the
 * path it builds to.
 */
export const ZZZ_CARGO_BINARY: CargoBinaryOptions = {
	workspace_dir: fileURLToPath(new URL('../../..', import.meta.url)),
	package: 'testing_zzz_server',
	bin: 'testing_zzzd'
};

/**
 * Where a Rust backend's `pglet_server` is built: zzz's own Cargo workspace
 * and `ZZZ_CARGO_BINARY`'s profile, so it runs the pglet the spine's
 * `fuz_testing` runs and shares the build of its library.
 */
export const ZZZ_PGLET_SERVER: PgletServerBinaryOptions = {
	workspace_dir: ZZZ_CARGO_BINARY.workspace_dir,
	profile: ZZZ_CARGO_BINARY.profile
};

/**
 * Open a database of its own for a Rust backend spawned outside the global
 * setup, as the global setup's `databases` does for a project's backend: a
 * `pglet_server` built from `ZZZ_PGLET_SERVER`, or a PostgreSQL database
 * under `FUZ_TEST_POSTGRES_URL`.
 *
 * @param name - the backend's name, which names the database
 * @returns the database; `close()` it after the backend's teardown
 */
export const open_rust_test_database = (name: string): Promise<TestDatabase> =>
	open_test_database({
		name,
		postgres_url: process.env[FUZ_TEST_POSTGRES_URL_ENV],
		pglet_server_bin: () => prepare_pglet_server_binary(ZZZ_PGLET_SERVER)
	});

interface ZzzBackendPaths extends TestBackendPaths {
	scoped_dir: string;
}

/**
 * Per-backend filesystem layout — generic paths via
 * `build_test_backend_paths`, plus the zzz-specific `scoped_dir` for
 * `PUBLIC_ZZZ_SCOPED_DIRS`. The Rust daemon-token writer expects
 * `{zzz_dir}/run/daemon_token`, so the daemon-token path is anchored to a
 * `zzz` dir under `paths.root` (the generic builder's tmpdir subtree), and
 * `daemon_token_dir_env` derives `PUBLIC_ZZZ_DIR` from it.
 */
const build_zzz_paths = (backend_name: string): ZzzBackendPaths => {
	const paths = build_test_backend_paths(`zzz_cross_${backend_name}`);
	return {
		...paths,
		daemon_token_path: join(paths.root, 'zzz', 'run', 'daemon_token'),
		scoped_dir: join(paths.root, 'scoped')
	};
};

interface MakeZzzRustBackendOptions {
	name: string;
	port: number;
	/** The backend's database, provisioned for it. */
	database_url: string;
	extra_env?: Record<string, string>;
}

/** The error lines zzz's own cross suites provoke on purpose, each with the test and why. */
const ZZZ_SUITE_BACKEND_ERRORS: ReadonlyArray<BackendLogAllowance> = [
	{
		pattern: 'failed to create terminal: PTY cwd change failed',
		reason:
			'`terminal_create_bad_cwd_fails`: a `cwd` that does not exist fails the spawn, which answers and logs as an internal error'
	}
];

/**
 * Rust-family wrapper that threads the zzz-specific env vars + port
 * variable name through the upstream builder. It spawns the built
 * `ZZZ_CARGO_BINARY`, which the global setup has just built, so a stale
 * binary never serves silently and a cold build runs outside the spawn's
 * health window. `PUBLIC_ZZZ_DIR` is the binary's daemon-token directory
 * (`init_daemon_token` writes `{zzz_dir}/run/daemon_token`), so it is set
 * through `daemon_token_dir_env` from `paths.daemon_token_path`.
 */
const make_zzz_rust_backend_config = ({
	name,
	port,
	database_url,
	extra_env
}: MakeZzzRustBackendOptions): BackendConfig => {
	const paths = build_zzz_paths(name);
	// the daemon starts its scoped-dir watcher once at boot and never retries,
	// so a missing dir leaves the scoped root unregistered for the whole run
	mkdirSync(paths.scoped_dir, { recursive: true });
	const config = make_default_rust_backend_config({
		name,
		port,
		start_command: [resolve_cargo_binary_path(ZZZ_CARGO_BINARY)],
		database_url,
		port_env_var: 'ZZZ_PORT',
		cookie_name: zzz_session_cookie_name(port),
		rust_log: 'info,zzz_server=info,testing_zzzd=info',
		capabilities: rust_capabilities,
		paths,
		daemon_token_dir_env: 'PUBLIC_ZZZ_DIR',
		extra_env: {
			...read_local_tool_env(),
			PUBLIC_ZZZ_SCOPED_DIRS: paths.scoped_dir,
			// the backend inherits the runner's `HOME`, and every root the
			// suites use — the scoped dir and each test's projects — sits
			// under `os.tmpdir()`, outside it when that's `/tmp`; allowlisted
			// here rather than loosening the root rule. The suites that pin
			// the rule open directories outside both.
			ZZZ_ROOTS_OUTSIDE_HOME: tmpdir(),
			// exact origins, the shape the production template and the CLI
			// ship — the backend's own two, the page it serves — never the
			// upstream harness's `http://localhost:*`, so the browser-gate
			// suite can show a page on another local port refused. Plus the
			// one the upstream suites send (`TEST_ORIGIN`, `rpc_call`'s default
			// `Origin`) — not zzz's dev origin, which no test backend but
			// `rust_dev_origins_backend_config`'s allows.
			FUZ_ALLOWED_ORIGINS: [
				`http://localhost:${port}`,
				`http://127.0.0.1:${port}`,
				TEST_ORIGIN
			].join(','),
			// the upstream builder opts into wildcards for its own
			// `http://localhost:*`; these lists have none, so boot as the CLI
			// and `cargo xtask dev` do, refusing one
			FUZ_ALLOW_ORIGIN_WILDCARDS: 'false',
			// zzz has no proxy in front of it; the proxy variant names one
			FUZ_TRUSTED_PROXIES: ',',
			...extra_env
		}
	});
	return with_backend_log_allowances(config, ZZZ_SUITE_BACKEND_ERRORS);
};

/**
 * A miniature adapter-static build — keyed by path relative to the static
 * dir — served by the `cross_backend_rust` backend (`ZZZ_STATIC_DIR`) so
 * `static.cross.test.ts` can check the SPA routing through the real router.
 * `docs.html` sits beside a `docs/` directory with no `index.html`, the shape
 * adapter-static emits for nested prerendered pages.
 */
export const STATIC_FIXTURE_FILES = {
	'index.html': '<!doctype html>index',
	'200.html': '<!doctype html>fallback',
	'chats.html': '<!doctype html>chats',
	'docs.html': '<!doctype html>docs',
	'docs/api.html': '<!doctype html>docs api',
	'_app/immutable/x.js': 'export const x = 1;'
} as const;

/**
 * Write `STATIC_FIXTURE_FILES` into a fresh `dir` — a previous run's contents
 * are removed first, so stale files can't mask a routing miss. Synchronous
 * because it runs in the backend-config factory, before the harness spawns the
 * binary (which requires the static dir to exist at boot).
 */
const write_static_fixture = (dir: string): void => {
	rmSync(dir, { recursive: true, force: true });
	for (const [path, content] of Object.entries(STATIC_FIXTURE_FILES)) {
		const file = join(dir, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
	}
};

/**
 * Rust backend, over the database at `database_url`. Serves
 * `STATIC_FIXTURE_FILES` as its frontend (`ZZZ_STATIC_DIR`).
 */
export const rust_backend_config = (database_url: string): BackendConfig => {
	const static_dir = join(build_zzz_paths('rust').root, 'static');
	write_static_fixture(static_dir);
	return make_zzz_rust_backend_config({
		name: 'rust',
		port: 4462,
		database_url,
		extra_env: { ZZZ_STATIC_DIR: static_dir }
	});
};

/**
 * Rust backend variant with trusted-proxy enabled. Used by the proxy
 * cross-backend suite, which can't share a backend instance with the
 * regular Rust project — flipping `FUZ_TRUSTED_PROXIES` mid-run isn't
 * supported (Rust parses it once at boot). Port `4463` so the proxy
 * binary doesn't collide with the regular Rust project on `4462`.
 */
export const rust_proxy_backend_config = (database_url: string): BackendConfig =>
	make_zzz_rust_backend_config({
		name: 'rust_proxy',
		port: 4463,
		database_url,
		extra_env: { FUZ_TRUSTED_PROXIES: '127.0.0.1' }
	});

/**
 * The home directory `rust_projects_backend_config`'s backend runs with — a
 * fresh directory under its tmpdir root, `0755`, so the registries a suite
 * writes under it are trusted (`file_trust.rs`: every directory from a
 * registry up to the home directory the user's alone to write).
 */
export const projects_backend_home = (): string =>
	join(build_zzz_paths('rust_projects').root, 'home');

/**
 * Rust backend for `project_registry.cross.test.ts`: `HOME` is a fixture
 * directory (`projects_backend_home`), so a registry can be opened the way
 * `zzz ~/dev` opens one — the walk for a registry stops below the home
 * directory, and trusts nothing under the temp root, which any user can
 * write. No roots outside it; its scoped dir is inside it. Its own project
 * and database, since `HOME` is read once at boot.
 */
export const rust_projects_backend_config = (database_url: string): BackendConfig => {
	const home = projects_backend_home();
	rmSync(home, { recursive: true, force: true });
	const scoped_dir = join(home, 'scoped');
	mkdirSync(scoped_dir, { recursive: true });
	chmodSync(home, 0o755);
	chmodSync(scoped_dir, 0o755);
	return make_zzz_rust_backend_config({
		name: 'rust_projects',
		port: 4465,
		database_url,
		extra_env: { HOME: home, PUBLIC_ZZZ_SCOPED_DIRS: scoped_dir, ZZZ_ROOTS_OUTSIDE_HOME: '' }
	});
};

/** The name of `rust_dev_origins_backend_config`'s backend, which names its database. */
export const RUST_DEV_ORIGINS_BACKEND_NAME = 'rust_dev_origins';

/**
 * A second Rust backend for `dev_origins.cross.test.ts`, started with the dev
 * env template's origin allowlist and no frontend of its own — what
 * `cargo xtask dev` runs. The suite spawns it itself, beside the
 * `cross_backend_rust` project's backend, over a database of its own
 * (`open_rust_test_database(RUST_DEV_ORIGINS_BACKEND_NAME)`).
 */
export const rust_dev_origins_backend_config = (database_url: string): BackendConfig =>
	make_zzz_rust_backend_config({
		name: RUST_DEV_ORIGINS_BACKEND_NAME,
		port: 4464,
		database_url,
		extra_env: { FUZ_ALLOWED_ORIGINS: read_dev_allowed_origins() }
	});
