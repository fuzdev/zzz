import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { execSync } from 'node:child_process';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { svelte_preprocess_mdz } from '@fuzdev/mdz/svelte_preprocess_mdz.ts';
import { svelte_preprocess_fuz_code } from '@fuzdev/fuz_code/svelte_preprocess_fuz_code.ts';
import { vite_plugin_fuz_css } from '@fuzdev/fuz_css/vite_plugin_fuz_css.ts';
import svelte_docinfo from 'svelte-docinfo/vite.js';
import { vite_plugin_pkg_json } from '@fuzdev/fuz_ui/vite_plugin_pkg_json.ts';
import {
	cross_backend_enabled,
	make_cross_backend_project
} from '@fuzdev/fuz_app/testing/cross_backend/make_cross_backend_project.ts';

import { check_dev_server_port, DEV_SERVER_PORT_VAR } from './src/lib/dev_server_port.ts';
// TODO debugging
// import {create_csp_directives} from '@fuzdev/fuz_ui/csp.ts';
// import {csp_directives_of_fuzdev} from '@fuzdev/fuz_ui/csp_of_fuzdev.ts';

const max_workers = Math.max(1, Math.ceil(availableParallelism() / 2));

// fails a unit or wasm test on any error it logs without declaring it
const LOGGED_ERROR_GATE = './src/test/logged_error_gate.ts';
// turns every `Logger` off, so a run's output is the tests'
const LOG_OFF = './src/test/log_off.ts';
// a static `$app/state` for the unit tests, which have no started app (`app_state_setup.ts`)
const APP_STATE_SETUP = './src/test/app_state_setup.ts';
const GLOBAL_SETUP = './src/test/cross_backend/global_setup.ts';
// The proxy variant is its own project: `FUZ_TRUSTED_PROXIES` is parsed once
// at boot, so its suite needs a backend spawned with the trust list set.
const PROXY_TEST = 'src/test/cross_backend/proxy.cross.test.ts';
// So is the registry suite: its backend runs with a fixture `HOME`, read once at boot.
const PROJECT_REGISTRY_TEST = 'src/test/cross_backend/project_registry.cross.test.ts';

// The `cross_backend_*` projects spawn the real Rust `zzz_server` binary via
// `globalSetup`, over a database it provisions per project (a `pglet_server` by
// default, PostgreSQL under `FUZ_TEST_POSTGRES_URL`). Gate them behind `FUZ_TEST_CROSS_BACKEND=1` so a bare
// `gro test` stays a fast, infra-free unit run and never spawns. Set the
// flag to opt in — required both for `gro test` to include them and for
// explicit `npx vitest run --project cross_backend_*` runs.
const cross_backend_projects = cross_backend_enabled()
	? [
			make_cross_backend_project({
				name: 'cross_backend_rust',
				global_setup: GLOBAL_SETUP,
				exclude: [PROXY_TEST, PROJECT_REGISTRY_TEST]
			}),
			make_cross_backend_project({
				name: 'cross_backend_rust_proxy',
				global_setup: GLOBAL_SETUP,
				include: [PROXY_TEST]
			}),
			make_cross_backend_project({
				name: 'cross_backend_rust_projects',
				global_setup: GLOBAL_SETUP,
				include: [PROJECT_REGISTRY_TEST]
			})
		]
	: [];

// The `fuz_terminal_wasm` project runs the tests that load libghostty-vt's wasm
// module, which isn't committed: `cargo xtask ghostty-vt` builds it (it needs
// Zig). The project exists only once the module does, so a local checkout
// without it runs everything else — saying so once per test run — and `unit`
// never runs these files. CI's `check` builds the module first, so there a missing one
// is an error, not a skip; a cross-backend run (`npm run test:cross`) runs none of
// them and doesn't need it.
const GHOSTTY_VT_MODULE = 'static/fuz_terminal/ghostty-vt.wasm';
// the binding's and renderer's tests, and the terminal view's, which mounts them
const GHOSTTY_VT_TESTS = [
	'src/test/fuz_terminal/**/*.wasm.test.ts',
	'src/test/TerminalView.wasm.test.ts'
];
const ghostty_vt_module_present = existsSync(new URL(`./${GHOSTTY_VT_MODULE}`, import.meta.url));
// only under vitest, never `vite dev` or a build
if (process.env.VITEST && !ghostty_vt_module_present) {
	const message = `${GHOSTTY_VT_MODULE} is missing — build it with \`cargo xtask ghostty-vt\``;
	if (process.env.CI && !cross_backend_enabled()) {
		throw new Error(`[vite.config] the fuz_terminal_wasm tests can't run: ${message}`);
	}
	console.warn(`[vite.config] skipping the fuz_terminal_wasm tests: ${message}`);
}
const ghostty_vt_projects = ghostty_vt_module_present
	? [
			{
				extends: true,
				test: {
					name: 'fuz_terminal_wasm',
					include: GHOSTTY_VT_TESTS,
					setupFiles: [LOG_OFF, LOGGED_ERROR_GATE],
					maxWorkers: max_workers,
					sequence: { groupOrder: 1 }
				}
			}
		]
	: [];

/**
 * Fails `vite dev` when the loaded `PUBLIC_ZZZ_SERVER_PORT` names a port other
 * than the one this server is about to serve on. `.env.development` is created
 * once and never rewritten, so its value can be a port this server no longer
 * uses, and the UI would send its RPC calls and file bytes there. Read as
 * SvelteKit reads it (the process env over the env files in the root), so the
 * value `cargo xtask dev` forces passes whatever the file says. Not `vite
 * preview` or a build, which serve what `gro build` baked in, and not vitest,
 * which serves no page.
 */
const zzz_dev_server_port = (): Plugin => ({
	name: 'zzz_dev_server_port',
	// only a dev server that listens: tools that just resolve this config, such as
	// `svelte-check`, never get here
	configureServer({ config }) {
		if (config.server.middlewareMode || process.env.VITEST) return;
		const error = check_dev_server_port({
			loaded: loadEnv(config.mode, config.root, DEV_SERVER_PORT_VAR)[DEV_SERVER_PORT_VAR],
			port: config.server.port,
			from_process_env: process.env[DEV_SERVER_PORT_VAR] !== undefined,
			mode: config.mode
		});
		if (error) throw new Error(error);
	}
});

export default defineConfig(({ mode }) => ({
	plugins: [
		zzz_dev_server_port(),
		sveltekit({
			preprocess: [svelte_preprocess_mdz(), svelte_preprocess_fuz_code(), vitePreprocess()],
			compilerOptions: { runes: true },
			// eslint-disable-next-line @typescript-eslint/no-deprecated -- its replacement is a new dependency
			inspector: true,
			// `200.html` is the SPA shell for every route that isn't prerendered
			// (dynamic routes like `/chats/[chat_id=uuid]`); zzzd serves it as the static
			// fallback (`crates/zzz_server/src/static_files.rs`, which names the file)
			adapter: adapter({ fallback: '200.html' }),
			paths: { relative: false }, // use root-absolute paths for SSR path comparison: https://svelte.dev/docs/kit/configuration#paths
			// csp: {
			// 	directives: create_csp_directives({
			// 		extend: [csp_directives_of_fuzdev],
			// 		directives: {
			// 			'connect-src': [
			// 				'self',
			// 				// TODO switch to use env vars
			// 				'ws://localhost:4461',
			// 			],
			// 			'frame-src': [
			// 				'self',
			// 				// enable iframing for the example sites
			// 				'https://css.fuz.dev/',
			// 				'https://fuz.dev/',
			// 				'https://*.fuz.dev/',
			// 			],
			// 		},
			// 	}),
			// },
			// dynamic routes inherit `prerender = true` from the root layout but have
			// no crawlable entries — they're served by the fallback shell instead
			prerender: { handleUnseenRoutes: 'ignore' },
			version: { name: execSync('git rev-parse HEAD').toString().trim() }
		}),
		// kept for its duplicate-export gate (the flat namespace); nothing imports its virtual module
		svelte_docinfo({ onDuplicates: 'throw' }),
		vite_plugin_fuz_css(),
		vite_plugin_pkg_json()
	],
	test: {
		// stubs the page global SvelteKit's `$app/env/public` dev module reads
		setupFiles: ['./src/test/sveltekit_env_setup.ts'],
		projects: [
			{
				extends: true,
				test: {
					name: 'unit',
					include: ['src/test/**/*.test.ts'],
					exclude: ['src/test/**/*.cross.test.ts', ...GHOSTTY_VT_TESTS],
					setupFiles: [LOG_OFF, LOGGED_ERROR_GATE, APP_STATE_SETUP],
					maxWorkers: max_workers,
					sequence: { groupOrder: 1 }
				}
			},
			...ghostty_vt_projects,
			...cross_backend_projects
		]
	},
	// In test mode, use browser conditions so Svelte's mount() resolves to the client version
	resolve: mode === 'test' ? { conditions: ['browser'] } : undefined,
	optimizeDeps: { exclude: ['@fuzdev/blake3-wasm'] },
	server: {
		// zzz's own port, pinned: the dev `FUZ_ALLOWED_ORIGINS` is exactly
		// `http://localhost:5460`, and `zzzd` trusts whatever page is served there. So not
		// Vite's default port, which any other project's dev server would take over once
		// this one stops, and `strictPort` so this one fails instead of moving to a port
		// `zzzd` refuses. No `host`: Vite binds the address `localhost` resolves to, the one
		// a browser tries first, and pinning the other family would leave that one free
		// for another process to serve as `localhost:5460`.
		port: 5460,
		strictPort: true,
		// Vite watches the whole root with one inotify watch per file, so build output and
		// caches (the Rust `target/` alone is tens of thousands of files) exhaust the
		// user's `max_user_watches` budget. Merged with SvelteKit's own ignores.
		watch: {
			ignored: ['**/target/**', '**/.fuz/**', '**/.gro/**', '**/build/**', '**/.zzz/**']
		},
		// `127.0.0.1`, where `zzzd` binds: another process can hold the port on `::1`, where `localhost` can lead
		proxy: {
			// `ws` too, so the `/api/ws` fallback works in dev - kit 3 writes the dev env to
			// `.svelte-kit/generated/`, and a test run rewrites it with test-mode values
			'/api': {
				target: `http://127.0.0.1:${process.env.PUBLIC_ZZZ_SERVER_PROXIED_PORT || '4461'}`,
				ws: true
			},
			// `/health` lives outside `/api`; proxy it to the daemon so the gate's
			// liveness probe hits zzzd in dev, not the SvelteKit SPA fallback.
			'/health': `http://127.0.0.1:${process.env.PUBLIC_ZZZ_SERVER_PROXIED_PORT || '4461'}`
		}
	},
	// `vite preview` serves the built frontend and proxies as `server` does. Its origin
	// is pinned off Vite's default preview port for the same reason, and is opt-in:
	// `zzzd` allows it only when `FUZ_ALLOWED_ORIGINS` names `http://localhost:5461`.
	preview: {
		port: 5461,
		strictPort: true
	}
}));
