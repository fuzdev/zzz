/**
 * A route's tab: the route a link or a load lands on opens or selects the
 * tab it names in the active editor group.
 *
 * @module
 */

import { untrack } from 'svelte';

import type { EditorTabAddress } from './action_specs.ts';
import type { EditorGroup } from './editor_group.svelte.ts';
import { frontend_context, type Frontend } from './frontend.svelte.ts';
import { tab_address_equals, to_tab_key } from './tab_address.ts';

/**
 * How settled the window's workspace is for a route's tab: `'loaded'` once
 * the session has loaded and the URL's `?project=` has been applied
 * (`Projects.url_project_settled`) — a project opened for it would otherwise
 * come up without the tab; `'failed'` while the session has failed, leaving
 * the window unscoped, so a page that says why (settings, capabilities)
 * still shows; else `null`.
 */
const to_workspace_settled = (app: Frontend): 'loaded' | 'failed' | null =>
	app.session_status === 'success' && app.projects.url_project_settled
		? 'loaded'
		: app.session_status === 'failure'
			? 'failed'
			: null;

/**
 * Opens the tab `get_address` names (`tab_open`, a preview) once the
 * window's workspace is settled (`to_workspace_settled`), and again whenever
 * the address changes (a route's params), or selects it where it's open
 * already. The wait is a latch that moves at most twice — to `'failed'`,
 * then to `'loaded'` when a retried session succeeds — so a session
 * reloading after a reconnect re-runs nothing and never pulls the selection
 * back to the route's tab, and an address read untracked is read once per
 * step. The upgrade opens the tab again only when the loaded session shows
 * another workspace than the failed one did; in the same one, whatever is
 * selected by then is the user's. `null` opens nothing. Call it in a route
 * component's init.
 */
export const open_route_tab = (get_address: () => EditorTabAddress | null): void => {
	const app = frontend_context.get();
	let settled: 'loaded' | 'failed' | null = $state(null);
	/** The group shown when the latch moved to `'failed'`. */
	let failed_group: EditorGroup | null = null;
	/** What the upgrade from `'failed'` asks of the next open, consumed once. */
	let upgrade: 'reopen' | 'keep' | null = null;
	$effect(() => {
		if (settled === 'loaded') return;
		const now = to_workspace_settled(app);
		const group = untrack(() => app.editor.active_group);
		if (now === 'failed' && settled === null) {
			failed_group = group;
			settled = now;
		} else if (now === 'loaded') {
			if (settled === 'failed') upgrade = group === failed_group ? 'keep' : 'reopen';
			settled = now;
		}
	});
	let opened_key: string | null = null;
	$effect(() => {
		if (settled === null) return;
		const address = get_address();
		const key = address && to_tab_key(address);
		if (upgrade !== null) {
			const step = upgrade;
			upgrade = null;
			if (step === 'keep') return;
			opened_key = null;
		}
		if (!address || key === opened_key) return;
		opened_key = key;
		untrack(() => {
			const selected = app.editor.active_group.selected_tab;
			if (selected && tab_address_equals(selected.address, address)) return;
			app.intents.tab_open({ tab: address });
		});
	});
};
