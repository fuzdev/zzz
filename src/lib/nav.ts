import { parse } from '@fuzdev/fuz_schema/schema.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';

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
