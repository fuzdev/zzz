/**
 * The app's views — every named surface `view_show` reveals — and what the
 * nav's rail, the main menu, the command palette, and the URLs read about
 * each. One entry per `ViewName`, so a view added to the schema without one
 * fails the typecheck.
 *
 * @module
 */

import type { SvgData } from '@fuzdev/fuz_ui/svg.ts';
import { resolve } from '$app/paths';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { parse } from '@fuzdev/fuz_schema/schema.ts';
import {
	icon_capability,
	icon_chat,
	icon_file,
	icon_list,
	icon_log,
	icon_model,
	icon_project,
	icon_prompt,
	icon_provider,
	icon_settings,
	icon_tab
} from '@fuzdev/fuz_ui/icons.ts';

import { logo_zzz } from './logos.ts';
import { icon_microphone } from './media_icons.ts';
import {
	EditorViewName,
	SidebarViewName,
	type ViewName,
	type ViewShowName,
	type ViewTabAddress
} from './action_specs.ts';

/**
 * Where a view lives in the frame by default: the sidebar, which the nav's
 * rail switches between, or the editor area, as a tab — about and tabs
 * excepted, routes outside the workbench (`is_workbench_route`).
 */
export type ViewHome = 'sidebar' | 'editor';

/**
 * What a view's `id` names, if it takes one: a `Uuid` (a chat, a prompt) or a
 * name (a model, a provider). A view that takes one also shows without it.
 */
export type ViewIdKind = 'uuid' | 'name' | null;

/** What the frame knows about one view. */
export interface ViewInfo {
	/** How the rail and the main menu name it. */
	readonly label: string;
	readonly icon: SvgData;
	readonly home: ViewHome;
	/** What a view tab's `id` names (`to_view_tab_id_error`) — `view_show` takes a Uuid, for a chat or a prompt only. */
	readonly id: ViewIdKind;
	/**
	 * An experimental page behind futuremode — the rail shows it in
	 * futuremode, the palette and the main menu never.
	 */
	readonly experimental: boolean;
}

/** Every view, in the palette's order. */
export const VIEWS: Readonly<Record<ViewName, ViewInfo>> = {
	home: { label: 'home', icon: logo_zzz, home: 'editor', id: null, experimental: false },
	chats: { label: 'chats', icon: icon_chat, home: 'sidebar', id: 'uuid', experimental: false },
	prompts: { label: 'prompts', icon: icon_prompt, home: 'editor', id: 'uuid', experimental: false },
	files: { label: 'explorer', icon: icon_file, home: 'sidebar', id: null, experimental: false },
	projects: {
		label: 'projects',
		icon: icon_project,
		home: 'editor',
		id: null,
		experimental: false
	},
	recordings: {
		label: 'recordings',
		icon: icon_microphone,
		home: 'editor',
		id: null,
		experimental: false
	},
	jobs: { label: 'jobs', icon: icon_list, home: 'editor', id: null, experimental: false },
	models: { label: 'models', icon: icon_model, home: 'editor', id: 'name', experimental: false },
	providers: {
		label: 'providers',
		icon: icon_provider,
		home: 'editor',
		id: 'name',
		experimental: false
	},
	capabilities: {
		label: 'capabilities',
		icon: icon_capability,
		home: 'editor',
		id: null,
		experimental: false
	},
	actions: { label: 'actions', icon: icon_log, home: 'editor', id: null, experimental: false },
	settings: {
		label: 'settings',
		icon: icon_settings,
		home: 'editor',
		id: null,
		experimental: false
	},
	about: { label: 'about', icon: logo_zzz, home: 'editor', id: null, experimental: false },
	tabs: { label: 'tabs', icon: icon_tab, home: 'editor', id: null, experimental: true }
};

/** Every view's name, in `VIEWS`' order. */
export const VIEW_NAMES: ReadonlyArray<ViewName> = Object.keys(VIEWS) as Array<ViewName>;

/** The views the command palette goes to (`view_show`), in its order — all but the experimental. */
export const LISTED_VIEW_NAMES: ReadonlyArray<ViewName> = VIEW_NAMES.filter(
	(view) => !VIEWS[view].experimental
);

/** The experimental views, which the rail shows in futuremode. */
export const EXPERIMENTAL_VIEW_NAMES: ReadonlyArray<ViewShowName> = VIEW_NAMES.filter(
	(view): view is ViewShowName => VIEWS[view].experimental && VIEWS[view].home !== 'sidebar'
);

/**
 * The views the main menu lists: the listed ones the rail doesn't show — not
 * the sidebar's, nor home and settings, which have the rail's logo and its
 * own button.
 */
export const MAIN_MENU_VIEW_NAMES: ReadonlyArray<ViewShowName> = LISTED_VIEW_NAMES.filter(
	(view): view is ViewShowName =>
		VIEWS[view].home !== 'sidebar' && view !== 'home' && view !== 'settings'
);

export const to_chats_url = (chat_id: Uuid | null): string =>
	chat_id ? resolve('/chats/[chat_id=uuid]', { chat_id }) : resolve('/chats');

export const to_prompts_url = (prompt_id: Uuid | null): string =>
	prompt_id ? resolve('/prompts/[prompt_id=uuid]', { prompt_id }) : resolve('/prompts');

/** The URL of a view's page, which `view_show` goes to — a chat or prompt by `id`, ignored for other views. */
export const to_view_url = (view: ViewName, id?: Uuid): string => {
	switch (view) {
		case 'home':
			return resolve('/');
		case 'chats':
			return to_chats_url(id ?? null);
		case 'prompts':
			return to_prompts_url(id ?? null);
		default:
			return resolve(`/${view}`);
	}
};

/**
 * Why a view tab's `id` doesn't fit its view (`ViewInfo.id`), `null` when it
 * does or there's none — `tab_open` refuses the tab.
 */
export const to_view_tab_id_error = ({ view, id }: ViewTabAddress): string | null => {
	if (id === undefined) return null;
	switch (VIEWS[view].id) {
		case null:
			return `the ${view} view takes no id`;
		case 'uuid':
			return parse(Uuid, id).ok ? null : `the ${view} view's id is a uuid`;
		case 'name':
			return id ? null : `the ${view} view's id is a name, not empty`;
	}
};

/** Whether `view` shows as a tab of the editor area — a view tab's (`EditorViewName`). */
export const is_editor_view = (view: ViewName): view is EditorViewName =>
	parse(EditorViewName, view).ok;

/** Whether `view` lives in the sidebar (`SidebarViewName`). */
export const is_sidebar_view = (view: ViewName): view is SidebarViewName =>
	parse(SidebarViewName, view).ok;

/**
 * The routes outside the workbench, by SvelteKit route id: their pages render
 * whole in the main area, where every other route shows the editor area.
 */
const ROUTES_OUTSIDE_WORKBENCH: ReadonlySet<string> = new Set(['/about', '/tabs']);

/**
 * Whether the route `route_id` names shows the editor area — all but about
 * and tabs, and no route (`null`, a page not found, whose error renders whole).
 */
export const is_workbench_route = (route_id: string | null): boolean =>
	route_id !== null && !ROUTES_OUTSIDE_WORKBENCH.has(route_id);

/**
 * The view a route outside the workbench shows (`is_workbench_route`) —
 * about's, tabs' — `null` for any other route.
 */
export const to_route_outside_view = (route_id: string | null): ViewName | null =>
	route_id === '/about' ? 'about' : route_id === '/tabs' ? 'tabs' : null;
