/**
 * Click handlers for links that act by an intent instead of navigating, and the
 * parsing of a URL's ids. Each handler acts only on a plain left click: one with
 * a modifier or another button is the browser's, and one handled already
 * (`defaultPrevented`) is ignored.
 *
 * @module
 */

import { parse } from '@fuzdev/fuz_schema/schema.ts';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { TabAddress, SidebarViewName, ViewShowName } from './action_specs.ts';

const is_plain_click = (e: MouseEvent): boolean =>
	!e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** A link's click handler that shows `view` by its intent (`view_show`). */
export const create_view_link_onclick =
	(app: Frontend, view: ViewShowName, id?: Uuid): ((e: MouseEvent) => void) =>
	(e) => {
		if (!is_plain_click(e)) return;
		e.preventDefault();
		app.intents.view_show(id === undefined ? { view } : { view, id });
	};

/**
 * A link's click handler that shows the sidebar's `view` (`sidebar_toggle`)
 * and focuses the sidebar, since the link may unmount with the view it
 * leaves. A view already shown stays, where the rail's click would hide it.
 *
 * Navigating to the view's bare URL would show it too, but its history entry
 * would then be rewritten to the current location, a duplicate of the one
 * before.
 */
export const create_sidebar_link_onclick =
	(app: Frontend, view: SidebarViewName): ((e: MouseEvent) => void) =>
	(e) => {
		if (!is_plain_click(e)) return;
		e.preventDefault();
		app.intents.sidebar_toggle({ show: true, view });
		app.ui.pending_sidebar_focus = true;
	};

/** A link's click handler that opens the tab at `tab` (`tab_open`). */
export const create_tab_link_onclick =
	(app: Frontend, tab: TabAddress): ((e: MouseEvent) => void) =>
	(e) => {
		if (!is_plain_click(e)) return;
		e.preventDefault();
		app.intents.tab_open({ tab });
	};

/**
 * A chat link's click handler: opens the chat's tab (`tab_open`), its input
 * asking for the focus.
 */
export const create_chat_link_onclick =
	(app: Frontend, chat_id: Uuid): ((e: MouseEvent) => void) =>
	(e) => {
		if (!is_plain_click(e)) return;
		e.preventDefault();
		app.intents.tab_open({ tab: { kind: 'chat', id: chat_id } });
		app.ui.pending_element_to_focus_key = chat_id;
	};

/**
 * A URL parameter's value as a `Uuid`, `null` when it isn't one. Here, not in
 * `location.ts`, because `src/params.ts` imports it and runs in Node at build
 * time, where `$app/paths` (which `location.ts` imports) doesn't resolve.
 */
export const parse_url_param_uuid = (value: unknown): Uuid | null => {
	if (!value) return null;
	const parsed = parse(Uuid, value);
	return parsed.ok ? parsed.value : null;
};
