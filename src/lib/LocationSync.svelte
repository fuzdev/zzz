<!--
@component

Keeps the URL and the window one, and renders nothing. The URL names the window's project
(`?project=`) and its location: the active editor group's focused tab, or `/` for an empty area
(`location.ts`).

State comes first, and the URL follows. A change of the window's project or focused tab is written as
a navigation, as a new history entry or in place (`Frontend.take_location_push`). The workbench's
routes render nothing of their own, so a write swaps nothing, and `goto`'s `reset: false` keeps the
focus and scroll. Off the workbench (about, tabs, a page not found) only the project is written.

When the URL moves on its own (a load, back or forward, a link), it is applied to the window: its
project first, then its location. A project that isn't open is opened if the page loaded with it.
Otherwise it is only offered (`Projects.url_notice`), since every window would see it reopen. A load
with `?open=` opens the path it names instead (`apply_open_param`).

Nothing is applied or written while a workspace's saved snapshot loads (`Workspaces.resuming`), so the
URL's location wins over the snapshot's selected tab.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { navigating, page } from '$app/state';

	import { frontend_context } from './frontend.svelte.ts';
	import { open_project_path, parse_project_path } from './project_helpers.ts';
	import { PROJECT_URL_PARAM, to_project_url_param } from './project_url.ts';
	import type { DiskfileDirectoryPath } from './diskfile_types.ts';
	import {
		to_location_href,
		to_app_location_path,
		to_location_request,
		to_url_tab_address,
		from_url_tab_address,
		type LocationRequest
	} from './location.ts';
	import { is_workbench_route } from './views.ts';
	import { tab_address_equals } from './tab_address.ts';

	const app = frontend_context.get();

	// unsettled until the load's param is applied
	app.projects.url_project_settled = false;

	// the href last applied or written — a change from it is the URL's, else the window's
	let seen_href: string | null = null;

	// the window's project at the last sync — a notice lasts until it moves
	let shown_root: DiskfileDirectoryPath | null | undefined = undefined;

	// the location an offered project's entry names, applied once a reopen switches to it
	let offered: { root: DiskfileDirectoryPath; request: LocationRequest | null } | null = null;

	// whether a write held while a navigation was under way was asked to push — taken from the mark as
	// it's set, which a `navigation` intent's clears a turn after it — so any navigation in the batch
	// makes the one write a push
	let held_push = false;

	// whether a load's `?open=` is being opened — its writes replace the entry it named, so a reload
	// never opens it again
	let opening = false;

	$effect(() => {
		// the session gives the open projects, and `home_dir` for `~`
		if (app.session_status !== 'success') return;
		// the saved workspaces first: the URL's location is applied over them
		if (app.workspaces.resuming) return;
		// a copy: the page's is read-only
		const url = new URL(page.url.href);
		const route_id = page.route.id;
		const params = page.params;
		// what moves the window's URL: tracked, read again where used
		app.projects.active?.root;
		const selected = app.editor.active_group.selected_tab?.address;
		// a terminal's by its `terminal_id`, which a restart moves
		if (selected) void to_url_tab_address(app, selected);
		app.projects.url_notice;
		app.projects.url_project_settled;
		const busy = !!navigating.type;
		untrack(() => sync(url, route_id, params, busy));
	});

	const sync = (
		url: URL,
		route_id: string | null,
		params: Record<string, string>,
		busy: boolean
	): void => {
		const root = app.projects.active?.root ?? null;
		if (shown_root !== undefined && root !== shown_root) app.projects.url_notice = null;
		shown_root = root;
		// mid-navigation `page.url` is still the one it leaves (the kit sets `navigating` first):
		// nothing applied or written until it ends, since a `goto` now would abort it, and a replace
		// landing before an earlier push would eat the entry before it — any push asked meanwhile
		// kept, but none while a load's `?open=` is opening, whose writes replace its entry
		if (busy) {
			const push = app.take_location_push();
			held_push = (push && !opening) || held_push;
			return;
		}
		if (url.href !== seen_href) {
			// the first URL applied is the page's own — a load or a pasted link
			const loaded = seen_href === null;
			seen_href = url.href;
			// a gesture's switch the URL overtook is the URL's now — never a later switch's
			app.take_location_push();
			held_push = false;
			apply_url(url, route_id, params, loaded);
		} else if (offered && root === offered.root) {
			// a reopen switched to the offered project: its entry's location, in place
			const { request } = offered;
			offered = null;
			if (request) apply_request(request);
		}
		write(url, route_id);
	};

	/**
	 * Writes the window's project and location to the URL, if they moved —
	 * not while a load's param is being applied, nor while an entry offers a
	 * project (it keeps naming the project and its location).
	 */
	const write = (url: URL, route_id: string | null): void => {
		const { projects } = app;
		if (!projects.url_project_settled || projects.url_notice?.reopen) return;
		const root = projects.active?.root ?? null;
		const pathname = is_workbench_route(route_id)
			? to_app_location_path(app, app.editor.active_group.selected_tab?.address ?? null)
			: url.pathname;
		// the location and the project alone: any other param, and a hash, rewritten away
		const next = new URL(to_location_href(pathname, root, app.home_dir), url);
		// taken even when the URL names it already: a mark left would push a later write
		const push = app.take_location_push() || held_push;
		held_push = false;
		if (next.href === url.href) return;
		seen_href = next.href;
		void goto(next, { replace: opening || !push, reset: false });
	};

	/** Applies the URL to the window: its project, then its location. */
	const apply_url = (
		url: URL,
		route_id: string | null,
		params: Record<string, string>,
		loaded: boolean
	): void => {
		offered = null;
		const open_param = loaded ? url.searchParams.get('open') : null;
		const param = url.searchParams.get(PROJECT_URL_PARAM);
		const root = app.projects.active?.root ?? null;
		const wanted = root && to_project_url_param(root, app.home_dir);
		const location = (): LocationRequest | null =>
			to_location_request(route_id, params, app.projects.active?.root ?? null, app.home_dir);
		const settle = (): void => {
			if (loaded) app.projects.url_project_settled = true;
		};
		if (open_param !== null) {
			opening = true;
			settle();
			void apply_open_param(open_param).finally(() => {
				opening = false;
			});
			return;
		}
		if (param === null || param === wanted) {
			settle();
			const request = location();
			if (request) apply_request(request);
			return;
		}
		void apply_project(param, loaded, route_id, params).finally(settle);
	};

	/**
	 * Activates the project the param names, then applies the URL's location
	 * in it — when it isn't open here, opening it first if `loaded`, else
	 * offering it.
	 */
	const apply_project = async (
		current: string,
		loaded: boolean,
		route_id: string | null,
		params: Record<string, string>
	): Promise<void> => {
		const { projects } = app;
		const href = seen_href;
		const parsed = parse_project_path(current, app.home_dir);
		if (!parsed.ok) {
			refuse(current, parsed.message);
			return;
		}
		const { path } = parsed;
		const root = (path.endsWith('/') ? path : path + '/') as DiskfileDirectoryPath;
		const request = (): LocationRequest | null =>
			to_location_request(route_id, params, root, app.home_dir);
		if (projects.activate_root(root)) {
			projects.url_notice = null;
			const r = request();
			if (r) apply_request(r);
			return;
		}
		if (!loaded) {
			// the entry keeps naming it: a reopen switches to it, then applies its location
			offered = { root, request: request() };
			projects.url_notice = { message: `${current} isn't open`, reopen: { path, label: current } };
			return;
		}
		const result = await projects.open(path);
		// the URL moved on meanwhile — it's the later one's to apply
		if (seen_href !== href) return;
		if (!result.ok) {
			refuse(current, result.error.message);
			return;
		}
		const { project } = result.value;
		if (!project) return; // closed here already
		projects.url_notice = null;
		// a project whose root is above the path: the param is rewritten to its root, in place
		projects.activate(project.id);
		const r = to_location_request(route_id, params, project.root, app.home_dir);
		if (r) apply_request(r);
	};

	/**
	 * Applies a location to the shown workspace: a tab selected where it's
	 * open in the active group (a terminal's in any group), else opened — not
	 * a gesture, so its intent's push is dropped: the URL is there already.
	 */
	const apply_request = (request: LocationRequest): void => {
		const group = app.editor.active_group;
		switch (request.kind) {
			case 'tab': {
				const address = from_url_tab_address(app, request.address);
				const selected = group.selected_tab;
				if (selected && tab_address_equals(selected.address, address)) return;
				// a terminal has one tab: focused in the shown workspace's group that has it, rather than
				// moved to the active group
				const shown =
					address.kind === 'terminal'
						? app.workspace.groups.find((g) => g.has(address))
						: group.get(address) && group;
				if (shown) {
					app.intents.tab_select({ tab: address, group: shown.id });
					if (shown !== group) app.intents.group_focus({ group: shown.id });
				} else {
					app.intents.tab_open({ tab: address });
				}
				break;
			}
			case 'home':
				// the empty area shows home; beside other tabs, home's tab
				if (group.ordered_tabs.length)
					app.intents.tab_open({ tab: { kind: 'view', view: 'home' } });
				break;
			case 'sidebar':
				// a request, not a location: shown, then the URL rewritten to the location
				app.workspace.toggle_sidebar(true, request.view);
				break;
			case 'outside':
				break;
		}
		app.take_location_push();
	};

	/**
	 * Opens what a load's `?open=` names — its project, and a file in a tab;
	 * an open that lands no file, or fails, shows the projects view, which
	 * says why (`Projects.open_notice`).
	 */
	const apply_open_param = async (param: string): Promise<void> => {
		const parsed = parse_project_path(param, app.home_dir);
		if (!parsed.ok) {
			app.projects.open_notice = { message: `can't open from URL: ${parsed.message}`, error: true };
			show_projects();
			return;
		}
		if (!(await open_project_path(app, parsed.path))) show_projects();
	};

	const show_projects = (): void => {
		app.intents.sidebar_toggle({ show: true, view: 'projects' });
	};

	/**
	 * Says why the URL's project can't be opened. The window keeps its own,
	 * and the param is then rewritten to it, in place.
	 */
	const refuse = (current: string, message: string): void => {
		app.projects.url_notice = {
			message: `can't open the project in the URL, ${current}: ${message}`,
			reopen: null
		};
	};
</script>
