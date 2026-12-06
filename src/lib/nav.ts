import { parse } from '@fuzdev/fuz_schema/schema.ts';
import type { SvgData } from '@fuzdev/fuz_ui/svg.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { ViewName } from './action_specs.ts';
import { VIEWS, to_view_url } from './views.ts';

export interface NavLinkItem {
	label: string;
	href: string;
	icon: SvgData;
}

// TODO fuz api for this in its library nav? look into it at the library -> docs rename
export interface NavItem {
	group: string;
	items: Array<NavLinkItem>;
}

// TODO generalize this pattern, it's one part of a hacky fix
// for the chats/prompts links to show the last selected id,
// if any, when not on the route directly.
// See also the `onNavigate` fix in the root layout for nulling out the value
// when navigating directly to the base route.
export const to_nav_link_href = (app: Frontend, label: string, href: string): string => {
	if (
		label === 'chats' &&
		app.chats.selected_id_last_non_null &&
		!(page.url.pathname === href || page.url.pathname.startsWith(href + '/'))
	) {
		return href + '/' + app.chats.selected_id_last_non_null;
	} else if (
		label === 'prompts' &&
		app.prompts.selected_id_last_non_null &&
		!(page.url.pathname === href || page.url.pathname.startsWith(href + '/'))
	) {
		return href + '/' + app.prompts.selected_id_last_non_null;
	}
	return href;
};

const to_nav_link_item = (view: ViewName): NavLinkItem => ({
	label: view,
	href: to_view_url(view),
	icon: VIEWS[view].icon
});

// TODO make this configurable
export const main_nav_items_default: Array<NavItem> = [
	{
		group: 'main',
		items: (['chats', 'prompts', 'files', 'projects', 'recordings', 'jobs'] as const).map(
			to_nav_link_item
		)
	},
	{ group: 'llms', items: (['models', 'providers'] as const).map(to_nav_link_item) },
	{
		group: 'system',
		items: (['about', 'capabilities', 'actions', 'settings'] as const).map(to_nav_link_item)
	}
];

/**
 * Navigate to a path only if we're not already on that path.
 * This avoids unnecessary navigation history changes when already at the destination.
 */
export const goto_unless_current = async (
	path: string | URL,
	options?: Parameters<typeof goto>[1]
): Promise<void> => {
	if (page.url.pathname === path) return;
	await goto(path, options);
};

/**
 * Parse and validate a UUID parameter value from the URL.
 */
export const parse_url_param_uuid = (value: unknown): Uuid | null => {
	if (!value) return null;
	const parsed = parse(Uuid, value);
	return parsed.ok ? parsed.value : null;
};
