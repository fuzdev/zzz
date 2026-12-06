/**
 * The editor area — the window's editor groups and the operations on their
 * tabs, whatever each tab shows (`app.editor`). The groups themselves are
 * the workspaces' (`Workspace.groups`), so a project switch swaps them;
 * what a tab's kind adds — holding a file, asking before a close — is
 * `EDITOR_TAB_KINDS`'.
 *
 * @module
 */

import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { EditorGroup, EditorTabCloseRequest } from './editor_group.svelte.ts';
import type { EditorTab } from './editor_tab.svelte.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import type { EditorTabAddress, TabCloseChoice } from './action_specs.ts';
import { tab_address_equals } from './tab_address.ts';
import { to_editor_tab_kind, type EditorTabCloseAnswer } from './editor_tab_kinds.ts';

/** What `EditorArea.resolve_close` reports: the outcome, or why a save failed. */
export type EditorTabCloseOutcome =
	| { ok: true; result: 'closed' | 'kept_open' | 'not_asked' }
	| Extract<EditorTabCloseAnswer, { ok: false }>;

/**
 * The window's editor area. Not a cell: it holds no state of its own — the
 * groups and their tabs are the workspaces'.
 */
export class EditorArea {
	readonly app: Frontend;

	/**
	 * The shown workspace's active group — where tabs open and what intents
	 * address by default (`Workspace.active_group`).
	 */
	readonly active_group: EditorGroup = $derived.by(() => this.app.workspace.active_group);

	/**
	 * Every open workspace's groups, the shown one's included — what holds a
	 * file (`has_file_tab`), and what a rename or a delete follows. A closed
	 * project's parked workspace isn't here (`Workspaces.remove`).
	 */
	readonly groups: ReadonlyArray<EditorGroup> = $derived.by(() =>
		this.app.workspaces.all.flatMap((workspace) => workspace.groups)
	);

	/** The active group's tab close waiting on the user — see `EditorGroup.pending_close_request`. */
	readonly pending_close_request: EditorTabCloseRequest | null = $derived.by(
		() => this.active_group.pending_close_request
	);

	constructor(app: Frontend) {
		this.app = app;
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
	 * Follows a renamed file in the tabs and their history, open
	 * (`EditorGroup.move_path`) and parked
	 * (`Workspaces.move_parked_path`). Called by `Diskfiles.rename`.
	 *
	 * @mutates this.groups - the tabs at `from`
	 */
	move_path(from: DiskfilePath, to: DiskfilePath): void {
		for (const group of this.groups) group.move_path(from, to);
		this.app.workspaces.move_parked_path(from, to);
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
	 * close. If it was the active group's selected tab, the selection is the
	 * newly selected tab's — see `Diskfiles.drop_pending_selection`. A draft
	 * isn't lost either way: it's app-level, and the file reopens on it.
	 */
	close_tab(tab: EditorTab): void {
		const { group } = tab;
		if (group.items.by_id.get(tab.id) !== tab) return;
		const was_selected = tab.is_selected && group === this.active_group;
		group.settle_close(tab);
		group.close_tab(tab.id);
		// closing the selected tab moved the selection, so the user moved on
		if (was_selected) this.app.diskfiles.drop_pending_selection();
	}

	/**
	 * Closes a tab as the user asked, like VS Code: a tab whose kind has a
	 * question first (`EditorTabKind.close_question` — a file with a draft)
	 * isn't closed yet — it becomes its group's pending close, for the user
	 * to answer (`resolve_close`). (An address has at most one tab in a
	 * group — see `EditorGroup`.)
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
	 * `save` and close — unless the question was cancelled while the save was
	 * in flight — `discard` and close, `keep` and close (a file whose project
	 * isn't open), or `cancel`. What saving and discarding mean is the tab's
	 * kind's (`EditorTabKind.resolve_close`). The `tab_close_resolve` intent's
	 * implementation.
	 *
	 * @returns the outcome, or the failed save's message
	 */
	async resolve_close(
		group: EditorGroup,
		address: EditorTabAddress,
		choice: TabCloseChoice
	): Promise<EditorTabCloseOutcome> {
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
		const answer = to_editor_tab_kind(tab.address).resolve_close(this.app, tab.address, choice);
		if (!answer) return { ok: true, result: 'not_asked' };
		let outcome: EditorTabCloseAnswer;
		if (answer instanceof Promise) {
			outcome = await answer;
			// cancelled (or dismissed) while a save was in flight — the tab stays
			if (request.cancelled) return { ok: true, result: 'kept_open' };
		} else {
			outcome = answer;
		}
		if (!outcome.ok) return outcome;
		this.close_tab(tab);
		return { ok: true, result: 'closed' };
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
	 * Forgets what `address` shows once it's gone — a diskfile that no
	 * longer exists, a deleted chat — in every open group: see
	 * `EditorGroup.remove_address`. A parked workspace keeps its tab: a
	 * closed project's files leave scope this way too, and a parked tab
	 * whose thing is gone says so when it shows.
	 */
	remove_address(address: EditorTabAddress): void {
		for (const group of this.groups) group.remove_address(address);
	}

	/**
	 * Makes the preview tab of what was just modified — a file edited, a
	 * chat sent in — permanent, in every group, as VS Code keeps an edited
	 * file's tab.
	 */
	handle_modified(address: EditorTabAddress): void {
		for (const group of this.groups) {
			const tab = group.get(address);
			if (tab && tab.id === group.preview_tab_id) group.promote_preview_to_permanent();
		}
	}
}
