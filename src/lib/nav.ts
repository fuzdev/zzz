import { parse } from '@fuzdev/fuz_schema/schema.ts';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { EditorTabAddress, SidebarViewName, ViewShowName } from './action_specs.ts';

/** Whether a click is a plain one — the left button, no modifier — not one for a new browser tab. */
const is_plain_click = (e: MouseEvent): boolean =>
	!e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * A link's click handler that shows `view` (`view_show`) — an intent,
 * where the link's own navigation would only name it — and leaves a
 * modified or other-button click (a new browser tab) to the browser.
 */
export const create_view_link_onclick =
	(app: Frontend, view: ViewShowName, id?: Uuid): ((e: MouseEvent) => void) =>
	(e) => {
		if (!is_plain_click(e)) return;
		e.preventDefault();
		app.intents.view_show(id === undefined ? { view } : { view, id });
	};

/**
 * A link's click handler that shows the sidebar's `view` (`sidebar_toggle`)
 * and focuses the sidebar, as the rail's click does — the link may unmount
 * with the view it leaves — rather than navigating to its bare URL, which
 * shows it too, but leaves a history entry the rewrite to the location makes
 * a duplicate of the one before. A modified or other-button click is the
 * browser's.
 */
export const create_sidebar_link_onclick =
	(app: Frontend, view: SidebarViewName): ((e: MouseEvent) => void) =>
	(e) => {
		if (!is_plain_click(e)) return;
		e.preventDefault();
		app.intents.sidebar_toggle({ show: true, view });
		app.ui.pending_sidebar_focus = true;
	};

/**
 * A link's click handler that opens the tab at `tab` (`tab_open`) — a
 * model's, a provider's — and leaves a modified or other-button click to the
 * browser.
 */
export const create_tab_link_onclick =
	(app: Frontend, tab: EditorTabAddress): ((e: MouseEvent) => void) =>
	(e) => {
		if (!is_plain_click(e)) return;
		e.preventDefault();
		app.intents.tab_open({ tab });
	};

/**
 * A chat link's click handler: opens the chat's tab (`tab_open`), its input
 * asking for the focus, and leaves a modified or other-button click to the
 * browser.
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
 * Parse and validate a UUID parameter value from the URL. Here, not in
 * `location.ts`, because `src/params.ts` imports it and runs in Node at build
 * time, where `$app/paths` (which `location.ts` imports) doesn't resolve.
 */
export const parse_url_param_uuid = (value: unknown): Uuid | null => {
	if (!value) return null;
	const parsed = parse(Uuid, value);
	return parsed.ok ? parsed.value : null;
};
