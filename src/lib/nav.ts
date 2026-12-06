import { parse } from '@fuzdev/fuz_schema/schema.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { ViewName } from './action_specs.ts';

/**
 * A link's click handler that shows `view` (`view_show`) — opening its tab,
 * which a click on the URL already shown wouldn't, the URL lagging the
 * focused tab — and leaves a modified or other-button click (a new browser
 * tab) to the browser.
 */
export const create_view_link_onclick =
	(app: Frontend, view: ViewName, id?: Uuid): ((e: MouseEvent) => void) =>
	(e) => {
		if (e.defaultPrevented || e.button !== 0) return;
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		app.intents.view_show(id === undefined ? { view } : { view, id });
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
