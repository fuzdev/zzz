/**
 * Saving a file from a view, pointing at the conflict notice when a conflict
 * blocks the save.
 *
 * @module
 */

import { tick } from 'svelte';

import type { DiskfileEditorState } from './diskfile_editor_state.svelte.ts';

/**
 * Saves the file, pointing at the conflict notice when a conflict blocks the
 * save. The conflict may be there up front, or come up while saving: a change
 * on disk that a read the save waits for brings in, or that the backend
 * refuses to write over (`DiskfileEditorState.save_changes`).
 *
 * Once the save was tried, a conflict takes the focus only if the focus is
 * where it was when the save started, or on `<body>`, and the edited content
 * is the same as then. Otherwise the user has likely moved on, and the focus
 * stays.
 *
 * @param focus_conflict - moves the focus to the conflict notice, or asks for
 *   it, and returns whether it did. After `false` for a conflict there up
 *   front, the save is tried, and this is called again under that rule if the
 *   conflict stands. The notice may render only during the save, so look it up
 *   on each call.
 * @returns what `DiskfileEditorState.save_changes` does, `false` for a save
 *   blocked up front
 */
export const save_from_view = async (
	editor_state: DiskfileEditorState,
	focus_conflict: () => boolean
): Promise<boolean> => {
	if (editor_state.has_conflict && focus_conflict()) return false;
	const focused_at_start = document.activeElement;
	const content_at_start = editor_state.current_content;
	const saved = await editor_state.save_changes();
	if (saved || !editor_state.has_conflict) return saved;
	const focused = document.activeElement;
	if (focused !== focused_at_start && focused !== document.body) return false;
	if (editor_state.current_content !== content_at_start) return false;
	// defensive: the notice has rendered by now in practice (Svelte flushes
	// in a microtask), but a tick costs nothing and covers a slower render
	await tick();
	focus_conflict();
	return false;
};

/**
 * The key (`Ui.request_element_focus`) that a file tab's conflict notice
 * takes the focus by — the tab's id, suffixed, as its editor's is the bare id.
 */
export const to_conflict_focus_key = (tab_id: string): string => tab_id + ':conflict';
