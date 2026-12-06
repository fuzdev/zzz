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
import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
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
import type { ViewName } from './action_specs.ts';

/**
 * Where a view lives in the frame by default: the sidebar, which the nav's
 * rail switches between, or the editor area — until the editor area is in
 * every page, the main area, as the view's page.
 */
export type ViewHome = 'sidebar' | 'editor';

/** What the frame knows about one view. */
export interface ViewInfo {
	/** How the rail and the main menu name it. */
	readonly label: string;
	readonly icon: SvgData;
	readonly home: ViewHome;
	/**
	 * An experimental page behind futuremode — the rail shows it in
	 * futuremode, the palette and the main menu never.
	 */
	readonly experimental: boolean;
}

/** Every view, in the palette's order. */
export const VIEWS: Readonly<Record<ViewName, ViewInfo>> = {
	home: { label: 'home', icon: logo_zzz, home: 'editor', experimental: false },
	chats: { label: 'chats', icon: icon_chat, home: 'sidebar', experimental: false },
	prompts: { label: 'prompts', icon: icon_prompt, home: 'editor', experimental: false },
	files: { label: 'explorer', icon: icon_file, home: 'sidebar', experimental: false },
	projects: { label: 'projects', icon: icon_project, home: 'editor', experimental: false },
	recordings: { label: 'recordings', icon: icon_microphone, home: 'editor', experimental: false },
	jobs: { label: 'jobs', icon: icon_list, home: 'editor', experimental: false },
	models: { label: 'models', icon: icon_model, home: 'editor', experimental: false },
	providers: { label: 'providers', icon: icon_provider, home: 'editor', experimental: false },
	capabilities: {
		label: 'capabilities',
		icon: icon_capability,
		home: 'editor',
		experimental: false
	},
	actions: { label: 'actions', icon: icon_log, home: 'editor', experimental: false },
	settings: { label: 'settings', icon: icon_settings, home: 'editor', experimental: false },
	about: { label: 'about', icon: logo_zzz, home: 'editor', experimental: false },
	tabs: { label: 'tabs', icon: icon_tab, home: 'editor', experimental: true }
};

/** Every view's name, in `VIEWS`' order. */
export const VIEW_NAMES: ReadonlyArray<ViewName> = Object.keys(VIEWS) as Array<ViewName>;

/** The views the command palette goes to (`view_show`), in its order — all but the experimental. */
export const LISTED_VIEW_NAMES: ReadonlyArray<ViewName> = VIEW_NAMES.filter(
	(view) => !VIEWS[view].experimental
);

/** The experimental views, which the rail shows in futuremode. */
export const EXPERIMENTAL_VIEW_NAMES: ReadonlyArray<ViewName> = VIEW_NAMES.filter(
	(view) => VIEWS[view].experimental
);

/**
 * The views the main menu lists: the listed ones the rail doesn't show — not
 * the sidebar's, nor home and settings, which have the rail's logo and its
 * own button.
 */
export const MAIN_MENU_VIEW_NAMES: ReadonlyArray<ViewName> = LISTED_VIEW_NAMES.filter(
	(view) => VIEWS[view].home !== 'sidebar' && view !== 'home' && view !== 'settings'
);

export const to_chats_url = (chat_id: Uuid | null): string =>
	chat_id ? resolve('/chats/[chat_id]', { chat_id }) : resolve('/chats');

export const to_prompts_url = (prompt_id: Uuid | null): string =>
	prompt_id ? resolve('/prompts/[prompt_id]', { prompt_id }) : resolve('/prompts');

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
