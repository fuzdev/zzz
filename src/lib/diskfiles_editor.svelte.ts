// @slop Claude Sonnet 3.7

import { boolean, with_default, type Infer, type InferInput } from '@fuzdev/fuz_schema/schema.ts';
import { type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import type { EditorGroup, EditorTabCloseRequest } from './editor_group.svelte.ts';
import type { EditorTab } from './editor_tab.svelte.ts';
import { DiskfileTreeState } from './diskfile_tree_state.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import type { EditorTabAddress, TabCloseChoice } from './action_specs.ts';
import { tab_address_equals } from './tab_address.ts';
import { to_editor_tab_kind } from './editor_tab_kinds.ts';

export const DiskfilesEditorJson = cell_json_schema(
	{
		show_sort_controls: with_default(boolean, false)
	},
	'DiskfilesEditor'
);
export type DiskfilesEditorJson = Infer<typeof DiskfilesEditorJson>;
export type DiskfilesEditorJsonInput = InferInput<typeof DiskfilesEditorJson>;

export type DiskfilesEditorOptions = CellOptions<typeof DiskfilesEditorJson>;

/**
 * Editor state management for diskfiles.
 */
export class DiskfilesEditor extends Cell<typeof DiskfilesEditorJson> {
	/** Controls visibility of sort controls in the file explorer's list mode. */
	show_sort_controls: boolean = $state.raw(false);

	/**
	 * The explorer's tree mode — its expanded folders and active row are the
	 * workspace's (`Workspace.tree_expanded`), so they survive a switch to the
	 * list and back, and each project keeps its own.
	 */
	readonly tree: DiskfileTreeState = new DiskfileTreeState({ app: this.app });

	/**
	 * The shown workspace's active group — where tabs open and what intents
	 * address by default (`Workspace.active_group`).
	 */
	readonly active_group: EditorGroup = $derived(this.app.workspace.active_group);

	/**
	 * Every open workspace's groups, the shown one's included — what holds a
	 * file (`has_file_tab`), and what a rename or a delete follows. A closed
	 * project's parked workspace isn't here (`Workspaces.remove`).
	 */
	readonly groups: ReadonlyArray<EditorGroup> = $derived(
		this.app.workspaces.all.flatMap((workspace) => workspace.groups)
	);

	/** The active group's tab close waiting on the user — see `EditorGroup.pending_close_request`. */
	readonly pending_close_request: EditorTabCloseRequest | null = $derived(
		this.active_group.pending_close_request
	);

	/** The tab `pending_close_request` asks about. */
	readonly pending_close_tab: EditorTab | undefined = $derived(this.pending_close_request?.tab);

	/** The id of `pending_close_tab`. */
	readonly pending_close_tab_id: Uuid | null = $derived(this.pending_close_tab?.id ?? null);

	constructor(options: DiskfilesEditorOptions) {
		super(DiskfilesEditorJson, options);
		this.init();
	}

	/**
	 * The group `id` names, the active one when omitted — `undefined` for an
	 * id no group has.
	 */
	to_group(id: Uuid | undefined): EditorGroup | undefined {
		if (id === undefined) return this.active_group;
		return this.groups.find((group) => group.id === id);
	}

	/**
	 * Whether the file at `path` has a tab in any group — what keeps a file
	 * the index no longer has, reads it first, and refuses a rename onto it.
	 */
	has_file_tab(path: DiskfilePath): boolean {
		return this.groups.some((group) => group.by_path.has(path));
	}

	/**
	 * Follows a renamed file in the editor's own state: its tab and history
	 * (`EditorGroup.move_path`) and the tree's active row
	 * (`DiskfileTreeState.move_path`). Called by `Diskfiles.rename`.
	 *
	 * @mutates this - the tabs and the tree
	 */
	move_path(from: DiskfilePath, to: DiskfilePath): void {
		for (const group of this.groups) group.move_path(from, to);
		this.app.workspaces.move_parked_path(from, to);
		this.tree.move_path(from, to);
	}

	/**
	 * Goes back, or forward, through the tabs the selection visited (see
	 * `EditorGroup.go_back`). The `tab_back` / `tab_forward` intents'
	 * implementation.
	 *
	 * @returns the address gone to, `null` with nowhere to go
	 */
	navigate(group: EditorGroup, direction: 'back' | 'forward'): EditorTabAddress | null {
		const address = direction === 'back' ? group.go_back() : group.go_forward();
		if (address) this.app.diskfiles.drop_pending_selection();
		return address;
	}

	/**
	 * Closes a tab, now — see `request_close_tab` for the user-facing
	 * close. If its file was the selected one, the selection is the newly
	 * selected tab's. A draft isn't lost either way: it's app-level, and the file
	 * reopens on it.
	 */
	close_tab(tab: EditorTab): void {
		const { group } = tab;
		if (group.items.by_id.get(tab.id) !== tab) return;
		const { diskfiles } = this.app;
		const was_selected_file = tab.is_selected && group === this.active_group;
		group.settle_close(tab);
		group.close_tab(tab.id);
		// closing the selected tab moved the selection, so the user moved on
		if (was_selected_file) diskfiles.drop_pending_selection();
	}

	/**
	 * Closes a tab as the user asked, like VS Code: a tab whose kind has a
	 * question first (`EditorTabKind.close_question` — a file with a draft)
	 * isn't closed yet — it becomes `pending_close_tab_id`, for the user to
	 * save, not save (`DiskfileEditorState.discard_draft`), or cancel. (An
	 * address has at most one tab in a group — see `EditorGroup`.)
	 *
	 * @returns whether the tab closed now
	 */
	request_close_tab(tab: EditorTab): boolean {
		if (tab.group.items.by_id.get(tab.id) !== tab) return false;
		const question_id = to_editor_tab_kind(tab.address).close_question(this.app, tab.address);
		if (question_id !== null) {
			tab.group.ask_close(tab, question_id);
			return false;
		}
		this.close_tab(tab);
		return true;
	}

	/**
	 * Answers the pending close of the tab at `address` (`request_close_tab`):
	 * `save` the draft and close — unless the question was cancelled while the
	 * save was in flight — `discard` it and close, `keep` it and close (a file
	 * whose project isn't open), or `cancel`. The `tab_close_resolve` intent's
	 * implementation.
	 *
	 * @returns the outcome, or the failed save's message
	 */
	async resolve_close(
		group: EditorGroup,
		address: EditorTabAddress,
		choice: TabCloseChoice
	): Promise<
		| { ok: true; result: 'closed' | 'kept_open' | 'not_asked' }
		| { ok: false; message: string; conflict: boolean }
	> {
		const request = group.pending_close_request;
		const tab = request?.tab;
		if (!request || !tab || !tab_address_equals(tab.address, address)) {
			return { ok: true, result: 'not_asked' };
		}
		if (choice === 'cancel') {
			group.cancel_close();
			return { ok: true, result: 'kept_open' };
		}
		if (choice === 'keep') {
			this.close_tab(tab);
			return { ok: true, result: 'closed' };
		}
		// only a file's tab asks — a draft outlives its editing state, so make one to discard or save it
		const editor_state =
			tab.path === null ? null : this.app.diskfiles.get_editor_state_at(tab.path);
		if (!editor_state) return { ok: true, result: 'not_asked' };
		if (choice === 'discard') {
			editor_state.discard_draft();
			this.close_tab(tab);
			return { ok: true, result: 'closed' };
		}
		// the draft, even if the editor shows an older entry
		const saved = await editor_state.save_draft();
		// cancelled (or dismissed) while the save was in flight — the tab stays
		if (request.cancelled) return { ok: true, result: 'kept_open' };
		if (saved) {
			this.close_tab(tab);
			return { ok: true, result: 'closed' };
		}
		return {
			ok: false,
			conflict: editor_state.has_conflict,
			message: editor_state.has_conflict
				? 'changed on disk since you edited it — overwrite or keep the disk version in the editor first'
				: (editor_state.save_error ?? 'not saved')
		};
	}

	/**
	 * Reopens the last closed tab whose address isn't open (see
	 * `EditorGroup.reopen_last_closed_tab`), and selects it.
	 */
	reopen_last_closed_tab(group: EditorGroup): EditorTabAddress | null {
		const tab = group.reopen_last_closed_tab();
		if (!tab) return null;
		this.app.diskfiles.drop_pending_selection();
		return tab.address;
	}

	/**
	 * Opens a tab — see `EditorGroup.open_tab` — and selects it.
	 */
	open_tab(tab: EditorTab): void {
		if (tab.group.items.by_id.get(tab.id) !== tab) return;
		tab.group.open_tab(tab.id);
		this.app.diskfiles.drop_pending_selection();
	}

	/**
	 * Forgets a diskfile that no longer exists, in every open group — see
	 * `EditorGroup.remove_diskfile`. A parked workspace keeps its tab: a
	 * closed project's files leave scope this way too.
	 */
	remove_diskfile(path: DiskfilePath): void {
		for (const group of this.groups) group.remove_diskfile(path);
	}

	/**
	 * Handles when a diskfile's content is modified.
	 */
	handle_file_modified(path: DiskfilePath): void {
		// a modified file's preview tab becomes permanent, in every group
		for (const group of this.groups) {
			const tab = group.by_path.get(path);
			if (tab && tab.id === group.preview_tab_id) group.promote_preview_to_permanent();
		}
	}

	/**
	 * Toggles the visibility of sort controls in the file explorer.
	 */
	toggle_sort_controls(value = !this.show_sort_controls): void {
		this.show_sort_controls = value;
	}

	/**
	 * Switches the file explorer to its tree and shows the file or folder at
	 * `path` there (`DiskfileTreeState.reveal`) — "reveal in tree" from a list
	 * row or a tab, both on the files page beside the explorer.
	 *
	 * @param path - a file's path, or a folder's with a trailing `/`
	 * @returns whether the path is in the tree
	 */
	reveal_in_tree(path: string): boolean {
		// another project's file isn't in this window's tree — leave the explorer as it is
		if (!this.app.diskfiles.explorer_roots.some((root) => path.startsWith(root))) return false;
		this.app.workspace.explorer_mode = 'tree';
		return this.tree.reveal(path);
	}
}
