/**
 * Every shipped `@fuzdev/fuz_app` cross suite zzz's capabilities admit, in one
 * `describe_spine_cross_suites` call, against the spawned `zzz_server`. A
 * suite added upstream runs here without a file of its own; one whose method
 * zzz doesn't mount skips itself, and each capability zzz lacks is declared
 * below with its reason.
 *
 * **Surface source — inline TS.** `create_rust_spine_consumer_surface_spec`
 * builds the declared surface from `all_action_specs` plus the routes the Rust
 * spine mounts for every consumer (`/health`, `fuz_auth::account_router`,
 * signup, bootstrap, one `/api/rpc` endpoint with the standard actions, and
 * the `host` layer the spine mounts by default). No backend dependency:
 * handlers are never invoked across the process boundary.
 *
 * @module
 */

import { create_role_registry, ROLE_ADMIN, ROLE_KEEPER } from '@fuzdev/fuz_app/auth/role_schema.ts';
import { inject_backend_handle } from '@fuzdev/fuz_app/testing/cross_backend/provided_context.ts';
import {
	create_rust_spine_consumer_rpc_endpoints,
	create_rust_spine_consumer_surface_spec
} from '@fuzdev/fuz_app/testing/cross_backend/rust_spine_consumer_surface.ts';
import {
	describe_spine_cross_suites,
	type SuiteOverrides
} from '@fuzdev/fuz_app/testing/cross_backend/spine_suites.ts';

import { all_action_specs } from '#lib/action_specs.ts';
import { RPC_MESSAGE_MAX_BYTES } from '#lib/rpc_message_limit.ts';
import { ZZZ_ID_ACCESS_EXEMPTIONS, ZZZ_ID_ACCESS_OVERRIDES } from './zzz_id_access_tables.ts';
import { ZZZ_ID_SEEDERS, ZZZ_ID_SEEDING_SKIPS } from './zzz_id_seeders.ts';

const handle = inject_backend_handle();

// zzz's per-port cookie name (`__Host-zzz_session_<port>`)
const session_cookie_name = handle.config.cookie_name;

const surface_options = {
	session_cookie_name,
	domain_action_specs: all_action_specs
};

// Built-in roles only — zzz registers no app-defined roles.
const roles = create_role_registry([]);

/** zzz's differences from the spine defaults. */
const overrides: SuiteOverrides = {
	// the `cross_backend_rust` backend serves its static frontend with a `200.html`
	// fallback (`ZZZ_STATIC_DIR`, pinned by `static.cross.test.ts`)
	origin_scope: { unrouted_status: 200 }
};

// zzz's writes that carry no rate class, each with its reason — the same
// table as `ZZZ_RATE_LIMIT_EXEMPTIONS` in
// `crates/zzz_server/src/zzz_action_specs/mod.rs`, whose Rust census holds it
// in-process; the public `ping` takes the IP class instead
const LOCAL_WRITE_REASON =
	"zzz is local-first on a loopback-fixed bind: any zzz credential carries the local user's authority, which a write budget would not narrow";
const TERMINAL_STREAM_REASON =
	"a terminal's input, size and flow-control stream, sent per keystroke, resize event and output chunk: a per-account budget would stall a live terminal";
const rate_limit_exemptions: Record<string, string> = {
	project_open: LOCAL_WRITE_REASON,
	project_close: LOCAL_WRITE_REASON,
	repo_focus: LOCAL_WRITE_REASON,
	repo_unfocus: LOCAL_WRITE_REASON,
	diskfile_update: LOCAL_WRITE_REASON,
	diskfile_create: LOCAL_WRITE_REASON,
	diskfile_delete: LOCAL_WRITE_REASON,
	diskfile_rename: LOCAL_WRITE_REASON,
	directory_create: LOCAL_WRITE_REASON,
	media_finalize: LOCAL_WRITE_REASON,
	transcription_create: LOCAL_WRITE_REASON,
	job_cancel: LOCAL_WRITE_REASON,
	terminal_create: LOCAL_WRITE_REASON,
	terminal_data_send: TERMINAL_STREAM_REASON,
	terminal_resize: TERMINAL_STREAM_REASON,
	terminal_ack: TERMINAL_STREAM_REASON,
	terminal_close: LOCAL_WRITE_REASON,
	completion_create: LOCAL_WRITE_REASON,
	workspace_save: LOCAL_WRITE_REASON
};

// the gated skips this backend owes: each capability flag it lacks, then the
// skips no flag explains — a skip nobody declared fails the run
// (`check_declared_skips`)
const NO_CELLS = 'zzz_server mounts no cell verbs (cell_crud, cell_relations)';
const NO_FACT_SERVING = 'zzz_server mounts no fact serving (fact_serving, fact_serving_admin_hash)';
const NO_READY = 'zzz_server mounts no /ready (ready)';
const SPA_FALLBACK =
	"the backend serves a built frontend, so an unrouted path outside /api gets its SPA shell, not the spine's 404 (spine_fallback)";
const NO_ROLE_GATED_WS = 'the /api/ws upgrade has no role gate (ws_role_gated)';

describe_spine_cross_suites(handle, {
	surface_source: create_rust_spine_consumer_surface_spec(surface_options),
	session_cookie_name,
	rpc_endpoints: create_rust_spine_consumer_rpc_endpoints(surface_options),
	roles,
	// the builtins only: keeper for the role-shaped cell grants (keeper reach is
	// not admin reach), admin for the conferral
	suite_roles: { cell_grant: ROLE_KEEPER, conferral: ROLE_ADMIN },
	// zzz caps `/api/rpc` and each `/api/ws` message at 16 MiB, not the spine's 1 MiB
	rpc_max_body_bytes: RPC_MESSAGE_MAX_BYTES,
	ws_max_message_bytes: RPC_MESSAGE_MAX_BYTES,
	overrides,
	rate_limit_exemptions,
	// `id_access_census.test.ts` runs the same census in-process
	id_access_exemptions: ZZZ_ID_ACCESS_EXEMPTIONS,
	id_access_overrides: ZZZ_ID_ACCESS_OVERRIDES,
	// zzz's terminal verbs, each over a terminal world (the spine's seeders
	// are inherited)
	id_seeders: ZZZ_ID_SEEDERS,
	id_seeding_skips: ZZZ_ID_SEEDING_SKIPS,
	// a generated `terminal_create` input names no command, which starts the
	// user's own shell with their rc files; `true` keeps the round trip's success
	// shape without one
	rpc_input_overrides: new Map([['terminal_create', { command: 'true', args: [] }]]),
	expected_capability_skips: {
		cell_crud: NO_CELLS,
		cell_relations: NO_CELLS,
		fact_serving: NO_FACT_SERVING,
		fact_serving_admin_hash: NO_FACT_SERVING,
		ready: NO_READY,
		spine_fallback: SPA_FALLBACK,
		ws_role_gated: NO_ROLE_GATED_WS
	},
	expected_skips: {}
});
