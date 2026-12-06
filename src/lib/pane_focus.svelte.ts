/**
 * The frame's one focus model for its panes — the sidebar, the auxbar, the
 * panel. Showing a pane leaves the focus where it is (a gesture that shows
 * a sidebar view — a rail click, a link, a palette go-to — focuses the
 * sidebar, `Ui.pending_sidebar_focus`); hiding a pane with the focus in
 * it gives the focus back to where it came from, else blurs it, so it
 * never drops to the page unseen — VS Code's.
 *
 * @module
 */

import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

/**
 * Creates a pane's focus model, attached to the pane's root. Call it in the
 * pane component's init: a pane that stays mounted while hidden (the panel,
 * turned inert) hands the focus back before it hides, and one that unmounts
 * (the side panes) as it goes.
 *
 * @param get_shown - whether the pane shows, read reactively
 * @returns the attachment for the pane's root element
 */
export const create_pane_focus = (get_shown: () => boolean): Attachment<HTMLElement> => {
	let root: HTMLElement | null = null;
	/** Where the focus was before it entered the pane. */
	let return_focus: HTMLElement | null = null;
	/**
	 * Whether the focus is inside — tracked, not read at teardown, when the
	 * pane is already detached and the focus dropped to the page. A focus
	 * that left for the page (a click on blank space) can't be told from the
	 * pane's removal, so it still counts as inside, and a later hide gives
	 * the focus back from the page too.
	 */
	let focused_inside = false;

	const focus_dropped = (): boolean =>
		!document.activeElement || document.activeElement === document.body;

	const give_back = (): void => {
		const target = return_focus;
		return_focus = null;
		focused_inside = false;
		if (target?.isConnected && !root?.contains(target)) {
			target.focus();
		} else if (document.activeElement instanceof HTMLElement && !focus_dropped()) {
			document.activeElement.blur();
		}
	};

	// before a hidden pane that stays mounted turns inert, which would drop the focus to the page
	$effect.pre(() => {
		if (get_shown()) return;
		untrack(() => {
			if (root?.contains(document.activeElement)) give_back();
		});
	});

	const onfocusin = (e: FocusEvent): void => {
		focused_inside = true;
		const from = e.relatedTarget;
		if (from instanceof Node && root?.contains(from)) return;
		// from the page or another window, there's nowhere to go back to
		return_focus = from instanceof HTMLElement ? from : null;
	};

	const onfocusout = (e: FocusEvent): void => {
		// no `relatedTarget` means the focus dropped to the page, e.g. as the pane is removed
		if (e.relatedTarget instanceof Node) focused_inside = !!root?.contains(e.relatedTarget);
	};

	return (el) => {
		root = el;
		el.addEventListener('focusin', onfocusin);
		el.addEventListener('focusout', onfocusout);
		return () => {
			el.removeEventListener('focusin', onfocusin);
			el.removeEventListener('focusout', onfocusout);
			// unmounted with the focus in it — dropped to the page, or not yet
			if (focused_inside && (focus_dropped() || el.contains(document.activeElement))) {
				give_back();
			}
			if (root === el) root = null;
		};
	};
};
