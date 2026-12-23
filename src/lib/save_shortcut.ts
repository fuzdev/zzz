/**
 * An editor's own save shortcut, Ctrl+S / Cmd+S while its textarea has
 * focus (`ContentEditor`'s `onsave`). A file tab's Ctrl+S is the workbench
 * keymap's (`file_save`).
 *
 * @module
 */

import { swallow } from '@fuzdev/fuz_util/dom.ts';

/**
 * The attribute an editor with a save of its own (`onsave`) puts on its
 * textarea, so the workbench's Ctrl+S (the keymap's `file_save`) leaves a key
 * typed there to it — a prompt part's file, say, rather than the file tab
 * behind it.
 */
export const SAVE_SHORTCUT_ATTRIBUTE = 'data-save-shortcut';

/** Whether `target` is in an editor that saves on Ctrl+S itself (`SAVE_SHORTCUT_ATTRIBUTE`). */
export const is_save_shortcut_target = (target: EventTarget | null): boolean =>
	target instanceof Element && target.closest(`[${SAVE_SHORTCUT_ATTRIBUTE}]`) !== null;

/**
 * Calls `save` on Ctrl+S / Cmd+S, with Shift too but not with Alt, swallowing
 * the event so the browser's save dialog never opens and a page-level
 * listener never saves a different editor than the focused one. An event a
 * handler already took (`defaultPrevented`) is ignored, and a held key saves
 * once per press.
 *
 * @param event - the keydown event
 * @param save - the editor's save, or nullish to let the event through untouched
 * @mutates event - swallowed (`preventDefault` + `stopImmediatePropagation`) when it's the shortcut
 */
export const handle_save_shortcut_keydown = (
	event: KeyboardEvent,
	save: (() => void) | null | undefined
): void => {
	if (!save || event.defaultPrevented) return;
	// case-insensitive so Caps Lock doesn't fall through to the browser's save dialog
	if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
		swallow(event);
		// a held key repeats — save once per press
		if (event.repeat) return;
		save();
	}
};
