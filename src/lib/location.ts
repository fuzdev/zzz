/**
 * The window's location — what the URL names: the focused tab of the
 * active editor group, or `/` for an empty editor area. `LocationSync`
 * writes it as state moves and applies it when the URL moves (back,
 * forward, a reload, a pasted link, a link clicked). These are its pure
 * halves: an address to a path, and a route back to an address.
 *
 * @module
 */

import { resolve } from '$app/paths';
import { parse } from '@fuzdev/fuz_schema/schema.ts';

import { DiskfilePath, type DiskfileDirectoryPath } from './diskfile_types.ts';
import { to_route_outside_view, to_view_url } from './views.ts';
import type { TabAddress, EditorViewName, SidebarViewName, ViewName } from './action_specs.ts';
import { parse_url_param_uuid } from './nav.ts';
import { to_project_url, to_project_url_param } from './project_url.ts';
import type { Frontend } from './frontend.svelte.ts';

/**
 * What a URL asks of the window: a tab focused (opened as a preview where it
 * isn't open), the editor area empty (`/`, home), a sidebar view shown (a
 * bare `/files`, `/chats`, or `/projects`, not a location: the URL is
 * rewritten to the focused one), or nothing — a route outside the workbench
 * (about, tabs), whose page renders whole.
 */
export type LocationRequest =
	| { readonly kind: 'tab'; readonly address: TabAddress }
	| { readonly kind: 'home' }
	| { readonly kind: 'sidebar'; readonly view: SidebarViewName }
	| { readonly kind: 'outside' };

/**
 * A file's path in its URL, `/files/` followed by: the path under the
 * window's project root; else `~/` and the path under the daemon's home;
 * else the absolute path, its leading `/` making a double slash. A path
 * under the root that would read as one of the others (a first segment
 * named `~`) takes the longer form. Each segment is percent-encoded, so
 * a name with `#`, `?`, `%`, or a space round-trips.
 *
 * @param path - the file's absolute path
 * @param root - the window's project root with its trailing `/`, `null` with no project
 * @param home_dir - the daemon's home with its trailing `/`, `null` when it has none
 */
export const to_file_location_path = (
	path: DiskfilePath,
	root: DiskfileDirectoryPath | null,
	home_dir: DiskfileDirectoryPath | null
): string => {
	let spelled: string;
	if (root !== null && path.startsWith(root) && !path.slice(root.length).startsWith('~/')) {
		spelled = path.slice(root.length);
	} else if (home_dir !== null && path.startsWith(home_dir)) {
		spelled = '~/' + path.slice(home_dir.length);
	} else {
		spelled = path; // absolute: its leading `/` follows the route's
	}
	return resolve('/files') + '/' + spelled.split('/').map(encodeURIComponent).join('/');
};

/**
 * The absolute path a `/files/[...path]` param names — see
 * `to_file_location_path` — or `null` when it names none (empty, a `~`
 * with no home known, a relative path with no project, a path that isn't
 * one). Read as written, never trimmed: a file's name may end in a space.
 *
 * @param param - the route's rest param, decoded
 * @param root - the window's project root with its trailing `/`, `null` with no project
 * @param home_dir - the daemon's home with its trailing `/`, `null` when it has none
 */
export const parse_file_location_param = (
	param: string,
	root: DiskfileDirectoryPath | null,
	home_dir: DiskfileDirectoryPath | null
): DiskfilePath | null => {
	const path = param.startsWith('~/')
		? home_dir && home_dir + param.slice(2)
		: param.startsWith('/')
			? param
			: param && root && root + param;
	if (!path) return null;
	const parsed = parse(DiskfilePath, path);
	return parsed.ok ? parsed.value : null;
};

/**
 * The path of the URL naming `address` focused — `/` for none (an empty
 * editor area), home's tab too.
 *
 * @param root - the window's project root with its trailing `/`, `null` with no project
 * @param home_dir - the daemon's home with its trailing `/`, `null` when it has none
 */
export const to_location_path = (
	address: TabAddress | null,
	root: DiskfileDirectoryPath | null,
	home_dir: DiskfileDirectoryPath | null
): string => {
	if (address === null) return resolve('/');
	switch (address.kind) {
		case 'file':
			return to_file_location_path(address.path, root, home_dir);
		case 'chat':
			return resolve('/chats/[chat_id=uuid]', { chat_id: address.id });
		case 'terminal':
			return resolve('/terminals/[terminal_id=uuid]', { terminal_id: address.id });
		case 'view': {
			const { view, id } = address;
			if (view === 'home') return resolve('/');
			if (id === undefined) return resolve(`/${view}`);
			switch (view) {
				case 'prompts': {
					// a prompt's tab takes only a Uuid (`to_view_tab_id_error`)
					const prompt_id = parse_url_param_uuid(id);
					return prompt_id
						? resolve('/prompts/[prompt_id=uuid]', { prompt_id })
						: resolve('/prompts');
				}
				// a name, encoded: the kit's `resolve` leaves `/`, `?`, and `#` as they are
				case 'models':
					return resolve('/models/[slug]', { slug: encodeURIComponent(id) });
				case 'providers':
					return resolve('/providers/[slug]', { slug: encodeURIComponent(id) });
				default:
					return resolve(`/${view}`); // a view that takes no id: `tab_open` refuses one
			}
		}
	}
};

/**
 * `path` with `?project=` naming the project at `root` (none for `null`) —
 * the URL `LocationSync` writes for a location, and a link's href, so a
 * modified click's new browser tab opens in the same project.
 *
 * @param path - an absolute path, as `to_location_path` gives it
 * @param root - the window's project root with its trailing `/`, `null` with no project
 * @param home_dir - the daemon's home with its trailing `/`, `null` when it has none
 */
export const to_location_href = (
	path: string,
	root: DiskfileDirectoryPath | null,
	home_dir: DiskfileDirectoryPath | null
): string => {
	// any base: only the path and query are kept (a `//` path parses as a host, leaving `/`)
	const url = to_project_url(
		new URL(path, 'http://localhost'),
		root && to_project_url_param(root, home_dir)
	);
	return url.pathname + url.search;
};

/**
 * `address` as its URL names it: a terminal's tab by the daemon's
 * `terminal_id`, which a reload keeps, rather than its cell's id, which a
 * reload remakes — the cell's while it has none yet (starting). Reactive:
 * a restart's new `terminal_id` moves it. See `from_url_tab_address`.
 */
export const to_url_tab_address = (app: Frontend, address: TabAddress): TabAddress => {
	if (address.kind !== 'terminal') return address;
	const terminal_id = app.terminals.items.get(address.id)?.terminal_id;
	return terminal_id ? { kind: 'terminal', id: terminal_id } : address;
};

/**
 * The tab address a URL's names (`to_url_tab_address`): a terminal's by the
 * cell of the terminal its id names — by `terminal_id`, one it had before a
 * restart (an earlier entry's), else the cell's own id — and one naming no
 * terminal here as it is, so its tab says it's gone.
 */
export const from_url_tab_address = (app: Frontend, address: TabAddress): TabAddress => {
	if (address.kind !== 'terminal') return address;
	const { terminals } = app;
	const terminal =
		terminals.get_by_terminal_id(address.id) ??
		terminals.find_by_past_terminal_id(address.id) ??
		terminals.items.get(address.id);
	return terminal ? { kind: 'terminal', id: terminal.id } : address;
};

/**
 * The path of the URL naming `address` focused, in the window — `to_location_path`
 * with a terminal's tab named as its URL names it (`to_url_tab_address`).
 */
export const to_app_location_path = (app: Frontend, address: TabAddress | null): string =>
	to_location_path(
		address && to_url_tab_address(app, address),
		app.projects.active?.root ?? null,
		app.home_dir
	);

/** A link's href to the tab at `address`, in the window's project (`to_location_href`). */
export const to_tab_href = (app: Frontend, address: TabAddress): string =>
	to_location_href(
		to_app_location_path(app, address),
		app.projects.active?.root ?? null,
		app.home_dir
	);

/** A link's href to `view`'s page, in the window's project (`to_location_href`). */
export const to_view_href = (app: Frontend, view: ViewName): string =>
	to_location_href(to_view_url(view), app.projects.active?.root ?? null, app.home_dir);

/** The routes that each name a view's tab, by route id. */
const VIEW_ROUTES: ReadonlyMap<string, EditorViewName> = new Map(
	(
		[
			'actions',
			'capabilities',
			'jobs',
			'models',
			'prompts',
			'providers',
			'recordings',
			'settings'
		] satisfies Array<EditorViewName>
	).map((view) => ['/' + view, view])
);

/**
 * What the route a URL matched asks of the window — see `LocationRequest`
 * — `null` for no route (a page not found).
 *
 * @param route_id - the matched route's id, `null` for none
 * @param params - its params, decoded
 * @param root - the window's project root with its trailing `/`, `null` with no project
 * @param home_dir - the daemon's home with its trailing `/`, `null` when it has none
 */
export const to_location_request = (
	route_id: string | null,
	params: Readonly<Record<string, string>>,
	root: DiskfileDirectoryPath | null,
	home_dir: DiskfileDirectoryPath | null
): LocationRequest | null => {
	if (to_route_outside_view(route_id)) return { kind: 'outside' };
	switch (route_id) {
		case null:
			return null;
		case '/':
			return { kind: 'home' };
		case '/files':
			return { kind: 'sidebar', view: 'files' };
		case '/chats':
			return { kind: 'sidebar', view: 'chats' };
		case '/projects':
			return { kind: 'sidebar', view: 'projects' };
		case '/files/[...path]': {
			const path = parse_file_location_param(params.path ?? '', root, home_dir);
			return path ? { kind: 'tab', address: { kind: 'file', path } } : null;
		}
		case '/chats/[chat_id=uuid]': {
			const id = parse_url_param_uuid(params.chat_id);
			return id ? { kind: 'tab', address: { kind: 'chat', id } } : null;
		}
		// the URL's id: `from_url_tab_address` finds its terminal
		case '/terminals/[terminal_id=uuid]': {
			const id = parse_url_param_uuid(params.terminal_id);
			return id ? { kind: 'tab', address: { kind: 'terminal', id } } : null;
		}
		case '/prompts/[prompt_id=uuid]':
			return {
				kind: 'tab',
				address: { kind: 'view', view: 'prompts', id: params.prompt_id }
			};
		case '/models/[slug]':
			return { kind: 'tab', address: { kind: 'view', view: 'models', id: params.slug } };
		case '/providers/[slug]':
			return { kind: 'tab', address: { kind: 'view', view: 'providers', id: params.slug } };
		default: {
			const view = VIEW_ROUTES.get(route_id);
			return view ? { kind: 'tab', address: { kind: 'view', view } } : null;
		}
	}
};
