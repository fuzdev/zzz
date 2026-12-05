/**
 * Keeps a tab's caret, selection, and scroll across its view unmounting
 * (VS Code's per-editor view state): only a group's selected tab is
 * mounted, so a view restores its tab's positions (`EditorTab.text_position`,
 * `preview_position`) as it shows and writes them back as it hides.
 *
 * Attachments, so the editors hosting the elements need no prop for it —
 * pass one through an `attrs` object under `createAttachmentKey()`.
 *
 * @module
 */

import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

import type { EditorTab, TabScrollPosition, TabTextPosition } from './editor_tab.svelte.ts';

/**
 * Restores a position once `ready` (the element is shown and has what it
 * showed: a textarea its text, a preview its blocks — a box hidden under a
 * compare can't scroll), then tracks the element's scroll
 * as it moves, and writes the position to the tab as the element goes —
 * or when the tab asks (`EditorTab.capture_view`). A tab reset since
 * (`EditorTab.reset_view`) is left alone.
 */
const attach_position = <TElement extends HTMLElement, TPosition extends TabScrollPosition>(
	tab: EditorTab,
	ready: () => boolean,
	read: (el: TElement, scroll: TabScrollPosition) => TPosition,
	get: () => TPosition | null,
	set: (position: TPosition) => void,
	restore: (el: TElement, position: TPosition) => void
): Attachment<TElement> => {
	return (el) => {
		const generation = tab.view_generation;
		let restored = false;
		// the last scroll seen — a box hidden or detached reads 0, so the live
		// one is read only while the element is laid out
		let scroll: TabScrollPosition = { scroll_top: el.scrollTop, scroll_left: el.scrollLeft };
		const is_laid_out = (): boolean => el.isConnected && el.getClientRects().length > 0;
		const track_scroll = (): void => {
			if (restored && is_laid_out()) {
				scroll = { scroll_top: el.scrollTop, scroll_left: el.scrollLeft };
			}
		};
		const capture = (): void => {
			// before the restore, nothing was shown yet to keep — what the tab has stays
			if (!restored || tab.view_generation !== generation) return;
			track_scroll();
			set(read(el, scroll));
		};
		$effect(() => {
			if (restored || !ready()) return;
			restored = true;
			untrack(() => {
				const position = get();
				if (position === null) return;
				restore(el, position);
				// a box hidden as it mounts (the editor under a compare) can't scroll yet: it keeps the
				// position for the next capture
				scroll = is_laid_out()
					? { scroll_top: el.scrollTop, scroll_left: el.scrollLeft }
					: { scroll_top: position.scroll_top, scroll_left: position.scroll_left };
			});
		});
		el.addEventListener('scroll', track_scroll, { passive: true });
		const remove_capturer = tab.add_view_capturer(capture);
		return () => {
			el.removeEventListener('scroll', track_scroll);
			remove_capturer();
			capture();
		};
	};
};

/**
 * Keeps a text editor's textarea's caret, selection, and scroll in
 * `tab.text_position`.
 *
 * @param tab - the tab the textarea shows in
 * @param ready - whether the textarea is shown and holds the text it showed (the file's content
 *   loaded, no compare over it) — until then it writes nothing back, so the tab keeps its position
 */
export const attach_tab_text_position = (
	tab: EditorTab,
	ready: () => boolean
): Attachment<HTMLTextAreaElement> =>
	attach_position<HTMLTextAreaElement, TabTextPosition>(
		tab,
		ready,
		(el, scroll) => ({
			selection_start: el.selectionStart,
			selection_end: el.selectionEnd,
			selection_direction: el.selectionDirection ?? 'none',
			...scroll
		}),
		() => tab.text_position,
		(position) => (tab.text_position = position),
		(el, position) => {
			// the selection first: setting it can scroll the caret into view. Offsets past a text
			// that shrank meanwhile clamp to its end, as `setSelectionRange` does
			el.setSelectionRange(
				position.selection_start,
				position.selection_end,
				position.selection_direction
			);
			el.scrollTop = position.scroll_top;
			el.scrollLeft = position.scroll_left;
		}
	);

/**
 * Keeps a scrolled box's scroll — the markdown preview's — in
 * `tab.preview_position`.
 *
 * @param tab - the tab the box shows in
 * @param ready - whether the box is shown and holds what it showed — until then it writes nothing
 *   back, so the tab keeps its position
 */
export const attach_tab_preview_position = (
	tab: EditorTab,
	ready: () => boolean
): Attachment<HTMLElement> =>
	attach_position<HTMLElement, TabScrollPosition>(
		tab,
		ready,
		(_el, scroll) => scroll,
		() => tab.preview_position,
		(position) => (tab.preview_position = position),
		(el, position) => {
			el.scrollTop = position.scroll_top;
			el.scrollLeft = position.scroll_left;
		}
	);
