<script lang="ts">
	import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
	import 'virtual:fuz.css';
	// declare every theme variable the imported stylesheets read (fuz_css also scans `.css`
	// imports; these keep the set explicit) - first fuz_code's `theme.css` and
	// `theme_highlight.css` (the same set)
	// @fuz-variables palette_a_50 palette_b_50 palette_d_50 palette_e_50 palette_f_50
	// @fuz-variables palette_g_50 palette_h_50 palette_i_50 palette_j_50 text_50
	import '@fuzdev/fuz_code/theme.css';
	import '@fuzdev/fuz_code/theme_highlight.css';
	// then its `theme_diff.css`, for `CodeDiff`
	// @fuz-variables positive_05 positive_20 negative_05 negative_20
	// @fuz-variables font_family_mono space_lg space_xs space_xs3
	import '@fuzdev/fuz_code/theme_diff.css';
	// then zzz's own `style.css`
	// @fuz-variables border_color_30 border_radius_xs2 border_width_1 border_width_2
	// @fuz-variables outline_color outline_width
	// @fuz-variables distance_sm font_family_sans font_size_sm input_height
	// @fuz-variables space_xs space_sm space_md space_xl7
	// @fuz-variables shade_10 shade_20 shade_30 shade_60 text_70 text_80 text_90 text_color
	// @fuz-variables palette_a_50
	// @fuz-variables shadow_sm shadow_bottom_xs shadow_bottom_xl
	// @fuz-variables shadow_inset_top_xs shadow_inset_top_sm shadow_inset_bottom_xs
	// @fuz-variables shadow_color_umbra shadow_alpha_30 shadow_alpha_40
	import './style.css';

	import { untrack } from 'svelte';
	import { contextmenu_attachment } from '@fuzdev/fuz_ui/contextmenu_state.svelte.ts';
	import { icon_refresh, icon_settings } from '@fuzdev/fuz_ui/icons.ts';
	import { Library } from '@fuzdev/fuz_ui/library.svelte.ts';
	import { BROWSER } from 'esm-env';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		AuthState,
		auth_state_context,
		create_session_recheck
	} from '@fuzdev/fuz_app/ui/auth_state.svelte.ts';
	import LoginForm from '@fuzdev/fuz_app/ui/LoginForm.svelte';
	import BootstrapForm from '@fuzdev/fuz_app/ui/BootstrapForm.svelte';
	import Alert from '@fuzdev/fuz_ui/Alert.svelte';
	import CopyToClipboard from '@fuzdev/fuz_ui/CopyToClipboard.svelte';
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';

	import { App } from '#lib/app.svelte.ts';
	import { AccountScopedApp } from '#lib/account_scoped_app.svelte.ts';
	import FrontendRoot from '#lib/FrontendRoot.svelte';
	import LocationSync from '#lib/LocationSync.svelte';
	import WorkspaceSync from '#lib/WorkspaceSync.svelte';
	import { library_context } from '#lib/library.ts';
	import { SiteState, site_context } from '@fuzdev/fuz_ui/site.svelte.ts';
	import { logo_zzz } from '@fuzdev/fuz_ui/logos.ts';
	import { library_json_from_modules } from '@fuzdev/fuz_util/library_json.ts';
	import pkg_json from 'virtual:pkg.json';
	import { ProviderJson } from '#lib/provider.svelte.ts';
	import create_zzz_config from '#lib/config.ts';
	import { ModelJson } from '#lib/model.svelte.ts';
	import {
		backend_reachable_context,
		is_public_route,
		PUBLIC_ROUTE_PATHS,
		to_auth_gate_state,
		to_auth_redirect
	} from '#lib/auth_gate.ts';
	import { BackendProbe } from '@fuzdev/fuz_app/ui/backend_probe.svelte.ts';
	import { create_detached } from '#lib/reactive_helpers.svelte.ts';
	import { confirm_unload_with_unsaved_changes } from '#lib/diskfile_helpers.ts';
	import { confirm_unload_while_recording } from '#lib/recording_helpers.ts';

	const { children } = $props();

	// the package's own fields alone (the about and capabilities pages read them) — no
	// modules, so the client bundle carries none of svelte-docinfo's analysis
	const library_json = library_json_from_modules(pkg_json, []);

	// Auth state — gates every route but the public one (about) behind
	// a session. Only the first check shows the gate's spinner: a later one
	// (a login or bootstrap in flight, a recheck) keeps the form mounted.
	const auth_state = auth_state_context.set(new AuthState());
	if (BROWSER) void auth_state.check_session();

	// Gate liveness probe — `check_session` can't distinguish a missing daemon
	// (a static build served on its own, or a stopped daemon) from a
	// logged-out 401, so probe the backend to say the daemon is needed instead
	// of showing a dead login form. Browser-only.
	const backend = new BackendProbe();
	if (BROWSER) void backend.probe();

	const public_route = $derived(
		is_public_route(
			page.url.pathname,
			PUBLIC_ROUTE_PATHS.map((path) => resolve(path))
		)
	);
	const gate_state = $derived(
		to_auth_gate_state({
			session_checked: auth_state.session_checked,
			backend_checked: backend.reachable !== null,
			backend_reachable: backend.reachable === true,
			verified: auth_state.verified,
			needs_bootstrap: auth_state.needs_bootstrap
		})
	);
	// a login or bootstrap returns to the page it replaced, deep link intact
	const auth_redirect = $derived(to_auth_redirect(page.url, resolve('/')));
	// public routes read this to say what they're missing (the daemon, or a login)
	backend_reachable_context.set(() => backend.reachable);

	library_context.set(new Library(library_json));
	site_context.set(new SiteState({ icon: logo_zzz, pkg_json }));

	// Re-verify the session when the backend hints it's gone. `recheck_session`
	// applies the answer itself, in the request that reads it: on `invalid` it
	// signs the tab out (`verified` off), which tears the App down and shows the
	// login gate; on `changed` (the browser's session cookie is another
	// account's now, e.g. a sign-in in another tab) it sets the new account with
	// `verified` still true, and `app_holder` disposes this account's App and
	// builds one for the new account — its unsaved drafts dropped, never carried
	// to another identity. Only a definitive answer counts (a 401, or a 200
	// naming another account), so a daemon restart doesn't log anyone out.
	// A session still valid after a revoked socket means an account-wide
	// revocation left this session alive (an API-token revoke-all), so
	// reconnect. Reconnect too when the answer couldn't tell (a timeout, a 5xx,
	// a network error), since nothing else reopens a revoked socket: if the
	// session did end, the new socket's upgrades are refused, and its failing
	// reconnects recheck.
	const recheck_session = create_session_recheck({
		recheck: async (signal) => {
			const answer = await auth_state.recheck_session(signal);
			if (answer === 'valid' || answer === 'unknown') app?.socket.reconnect_revoked();
			return answer;
		}
	});

	// The frontend's App, one per signed-in account (see `AccountScopedApp`)
	// TODO init properly from data
	const app_holder = new AccountScopedApp<App>({
		create: () => {
			const zzz_config = create_zzz_config();
			// detached from the effect that runs this — the app outlives it (see `create_detached`)
			const new_app = create_detached(() => {
				const created = new App({ on_unauthenticated: () => void recheck_session() });
				// not the shared `recheck_session`, which could join a read sent before the revoke
				created.action_handlers.role_grant_revoked = {
					receive: () => void auth_state.recheck_session()
				};
				created.add_providers(zzz_config.providers.map((p) => parse_or_throw(ProviderJson, p))); // TODO handle errors
				created.models.add_many(zzz_config.models.map((m) => parse_or_throw(ModelJson, m))); // TODO handle errors
				return created;
			});
			if (BROWSER) {
				(window as any).app = new_app; // no types for this, just for runtime convenience
				new_app.boot_session();
			}
			return new_app;
		},
		// the session gone (logout, or a recheck found it revoked/expired) or another
		// account's — its socket stops reconnecting, and a fresh one starts for whoever signs in
		dispose: (old_app) => {
			old_app.dispose();
			if (BROWSER && (window as any).app === old_app) (window as any).app = undefined;
		}
	});
	const app = $derived(app_holder.current);

	$effect.pre(() => {
		const verified = auth_state.verified;
		const account_id = auth_state.account?.id;
		untrack(() => app_holder.sync(verified, account_id));
	});

	// The server closed the socket as revoked, or reconnects keep failing (a
	// browser can't tell an expired session's 401 upgrade from a downed daemon).
	$effect(() => {
		if (!app) return;
		if (app.socket.revoked || app.socket.reconnect_count >= 2) {
			void recheck_session();
		}
	});

	// Feed each socket connect to `handle_socket_connect`: it runs the boot
	// load that `boot_session` deferred to the first connect, and resyncs after
	// a load the socket didn't carry (an HTTP fallback, or before a reconnect —
	// notifications sent while the socket was down are lost).
	$effect(() => {
		if (!app) return;
		const current_app = app;
		const connect_time = current_app.socket.last_connect_time;
		untrack(() => current_app.handle_socket_connect(connect_time));
	});
</script>

<svelte:head>
	<title>Zzz</title>
</svelte:head>

<!-- drafts live only in memory, and leaving ends a recording, so either asks first -->
<svelte:window
	onbeforeunload={(e) => {
		confirm_unload_with_unsaved_changes(e, app?.diskfiles);
		confirm_unload_while_recording(e, app?.recorder);
	}}
/>

<svelte:body
	{@attach contextmenu_attachment([
		{
			snippet: 'text',
			props: {
				content: 'settings',
				icon: icon_settings,
				run: () => {
					app?.intents.view_show({ view: 'settings' });
				}
			}
		},
		{
			snippet: 'text',
			props: {
				content: 'reload',
				icon: icon_refresh,
				run: () => {
					location.reload();
				}
			}
		}
	])}
/>

{#if auth_state.verified && app}
	<!-- keyed: `FrontendRoot` sets its context once, so another account's App remounts the tree -->
	{#key app}
		<FrontendRoot {app}>
			<LocationSync />
			<WorkspaceSync />
			{@render children()}
		</FrontendRoot>
	{/key}
{:else if public_route}
	<!-- about needs neither a session nor the daemon -->
	{@render children()}
{:else}
	<div class="gate">
		{#if gate_state === 'checking'}
			<p class="text_50">verifying session...</p>
		{:else if gate_state === 'daemon_unreachable'}
			<Svg data={logo_zzz} size="var(--icon_size_xl)" />
			<h1>zzz</h1>
			<blockquote>nice web things for the tired 💤</blockquote>
			<div class="width_atmost_sm">
				<Alert status="error">
					<p class="mt_0 mb_sm"><strong>This page needs the zzz daemon.</strong></p>
					<p class="mb_sm">Start it, then reload:</p>
					<p class="row gap_sm mb_sm">
						<code>zzz daemon start</code>
						<CopyToClipboard text="zzz daemon start" />
					</p>
					<p class="mb_sm">(or run <code>zzz</code> to start it and open a browser)</p>
					<p class="row gap_sm mb_0">
						<span>in a zzz checkout:</span>
						<code>cargo xtask dev</code>
						<CopyToClipboard text="cargo xtask dev" />
					</p>
				</Alert>
			</div>
			<p>
				The <a href={resolve('/about')}>about page</a> works without it.
			</p>
		{:else if gate_state === 'bootstrap'}
			<h1>zzz</h1>
			<p>No accounts exist yet. Create the first admin account.</p>
			<p>
				The bootstrap token is in the file the daemon's <code>FUZ_BOOTSTRAP_TOKEN_PATH</code> names:
			</p>
			<ul>
				<li class="row gap_sm">
					<code>cat ~/.zzz/bootstrap_token</code>
					<CopyToClipboard text="cat ~/.zzz/bootstrap_token" />
					<span>(the <code>zzz</code> CLI)</span>
				</li>
				<li class="row gap_sm">
					<code>cat .zzz/bootstrap_token</code>
					<CopyToClipboard text="cat .zzz/bootstrap_token" />
					<span>(<code>cargo xtask dev</code>, in the checkout)</span>
				</li>
			</ul>
			<p>
				Missing? It's deleted once an admin exists — <code>zzz init</code> creates a new one, then
				restart the daemon.
			</p>
			<BootstrapForm redirect_on_bootstrap={auth_redirect} />
		{:else}
			<h1>zzz</h1>
			<div class="width_atmost_sm">
				<LoginForm redirect_on_login={auth_redirect} />
			</div>
			<p class="text_50">
				No account yet? <code>zzz init</code> recreates the bootstrap token if it's gone (it's
				deleted once the first admin exists); then restart the daemon.
			</p>
		{/if}
	</div>
{/if}

<style>
	.gate {
		display: flex;
		flex-direction: column;
		align-items: center;
		margin: 0 auto;
		padding: var(--space_xl5) var(--space_lg);
	}
</style>
