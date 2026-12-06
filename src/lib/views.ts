/**
 * The app's views — every named surface `view_show` reveals — and what the
 * nav, the command palette, and the URLs read about each. One entry per
 * `ViewName`, so a view added to the schema without one fails the typecheck.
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

/** What the frame knows about one view. */
export interface ViewInfo {
	readonly icon: SvgData;
	/**
	 * Whether the command palette lists it — `false` for the experimental
	 * pages behind futuremode.
	 */
	readonly listed: boolean;
}

/** Every view, in the palette's order. */
export const VIEWS: Readonly<Record<ViewName, ViewInfo>> = {
	home: { icon: logo_zzz, listed: true },
	chats: { icon: icon_chat, listed: true },
	prompts: { icon: icon_prompt, listed: true },
	files: { icon: icon_file, listed: true },
	projects: { icon: icon_project, listed: true },
	recordings: { icon: icon_microphone, listed: true },
	jobs: { icon: icon_list, listed: true },
	models: { icon: icon_model, listed: true },
	providers: { icon: icon_provider, listed: true },
	capabilities: { icon: icon_capability, listed: true },
	actions: { icon: icon_log, listed: true },
	settings: { icon: icon_settings, listed: true },
	about: { icon: logo_zzz, listed: true },
	tabs: { icon: icon_tab, listed: false }
};

/** Every view's name, in `VIEWS`' order. */
export const VIEW_NAMES: ReadonlyArray<ViewName> = Object.keys(VIEWS) as Array<ViewName>;

/** The views the command palette goes to (`view_show`), in its order. */
export const LISTED_VIEW_NAMES: ReadonlyArray<ViewName> = VIEW_NAMES.filter(
	(view) => VIEWS[view].listed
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
