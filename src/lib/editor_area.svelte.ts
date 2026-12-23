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
import {
	to_editor_tab_view_json,
	type EditorTab,
	type EditorTabViewJson
} from './editor_tab.svelte.ts';
import type { Workspace } from './workspace.svelte.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import type { TabAddress, TabCloseChoice, TerminalTabAddress } from './action_specs.ts';
import { tab_address_equals } from './tab_address.ts';
import { to_editor_tab_kind, type EditorTabCloseAnswer } from './editor_tab_kinds.ts';

/** A tab's view state before anything's set — a terminal's, which has none of its own. */
const EMPTY_VIEW_JSON: EditorTabViewJson = {
	markdown_mode: null,
	compare_base: null,
	text_position: null,
	preview_position: null
};

/** What `EditorArea.resolve_close` reports: the outcome, or why a save failed. */
export type EditorTabCloseOutcome =
	| { ok: true; result: 'closed' | 'kept_open' | 'not_asked' }
	| Extract<EditorTabCloseAnswer, { ok: false }>;

/** The window's editor area. Not a cell: it holds no state of its own but a drag's. */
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

	/**
	 * The tab being dragged, set and cleared by `EditorGroupView`, which reads
	 * it to take a drop from another group. A tab closed mid-drag can be left
	 * here, so check that its group still has it.
	 */
	dragged_tab: EditorTab | null = $state.raw(null);

	constructor(app: Frontend) {
		this.app = app;
	}

	/** The group `id` names, the active one when omitted — `undefined` for an id no group has. */
	to_group(id: Uuid | undefined): EditorGroup | undefined {
		if (id === undefined) return this.active_group;
		return this.groups.find((group) => group.id === id);
	}

	/** The open workspace `group` is in, `undefined` for a group no open workspace has. */
	to_workspace(group: EditorGroup): Workspace | undefined {
		return this.app.workspaces.all.find((workspace) => workspace.groups.includes(group));
	}

	/**
	 * Closes `group` if a tab leaving it emptied it — a group closes with its
	 * last tab, unless it's its workspace's only one
	 * (`Workspace.remove_group_if_empty`).
	 */
	#remove_group_if_empty(group: EditorGroup): void {
		if (group.items.size === 0) this.to_workspace(group)?.remove_group_if_empty(group);
	}

	/**
	 * Moves `tab` to `to`, another group of its workspace, and selects it there:
	 * a permanent tab with its view state, in front of the tab at `before`, or
	 * at the end for `null` or a `before` that `to` doesn't have. When `to` has
	 * a tab at the address already, that one is selected instead, keeping its
	 * own place and view state, and `tab` closes, as VS Code does. `to` becomes
	 * the active group, and a group the move empties closes. UI calls the
	 * `tab_move` intent, not this.
	 *
	 * @returns `false`, with nothing changed, when `tab` is closed or in `to`
	 *   already, or `to` isn't in its workspace, else `true`
	 */
	move_tab_to_group(tab: EditorTab, to: EditorGroup, before: TabAddress | null): boolean {
		const from = tab.group;
		if (from === to || from.items.by_id.get(tab.id) !== tab) return false;
		const workspace = this.to_workspace(from);
		if (!workspace?.groups.includes(to)) return false;
		tab.capture_view();
		// the new tab holds what it shows before the old one lets go
		to.insert(tab.address, to_editor_tab_view_json(tab), before);
		from.settle_close(tab);
		from.remove_moved_tab(tab.id);
		workspace.focus_group(to);
		this.#remove_group_if_empty(from);
		return true;
	}

	/**
	 * The terminals shown in a tab of an open workspace's group, by their
	 * cell's id — a terminal's one view, so the panel doesn't list them
	 * (`Terminals.in_panel`). A parked workspace's don't count: a closed
	 * project's terminal goes back to the panel until the project reopens;
	 * nor do the no-project window's while a project shows
	 * (`Workspaces.holding`).
	 */
	readonly terminal_ids: ReadonlySet<Uuid> = $derived.by(() => {
		const ids: Set<Uuid> = new Set();
		for (const workspace of this.app.workspaces.holding) {
			for (const group of workspace.groups) {
				for (const tab of group.items.values) {
					if (tab.address.kind === 'terminal') ids.add(tab.address.id);
				}
			}
		}
		return ids;
	});

	/**
	 * The tab showing the terminal `id`, in any open workspace's group — a
	 * workspace that holds its terminals' first (`Workspaces.holding`), so a
	 * stale tab in the hidden no-project window never shadows the live one.
	 */
	find_terminal_tab(id: Uuid): EditorTab | undefined {
		const address: TerminalTabAddress = { kind: 'terminal', id };
		const { holding, all } = this.app.workspaces;
		for (const workspace of [...holding, ...all.filter((w) => !holding.includes(w))]) {
			for (const group of workspace.groups) {
				const tab = group.get(address);
				if (tab) return tab;
			}
		}
		return undefined;
	}

	/**
	 * Takes every tab of the terminal at `address` but `keep` out of its
	 * group, unremembered — what keeps a terminal to one view however its
	 * tabs came to be (a restore beside a hidden window's stale one, a
	 * reopen).
	 */
	#remove_other_terminal_tabs(address: TerminalTabAddress, keep: EditorTab | null): void {
		for (const group of this.groups) {
			const tab = group.get(address);
			if (tab && tab !== keep) this.#remove_tab_moved_out(tab);
		}
	}

	/**
	 * Shows the terminal at `address` in a permanent tab of `group` and
	 * selects it. It's the terminal's one view, so the terminal leaves the panel
	 * (`terminal_ids`) and any other tab it had. One already in `group` keeps
	 * its place, and one in another group of the same workspace moves to the end
	 * of `group`. With no tab in the workspace, a new one opens after the
	 * selected tab, never in the preview's place.
	 */
	open_terminal(address: TerminalTabAddress, group: EditorGroup): EditorTab {
		const existing = group.get(address) ?? this.find_terminal_tab(address.id);
		let tab: EditorTab;
		if (existing?.group === group) {
			group.pin_tab(existing.id);
			tab = existing;
		} else if (existing && this.to_workspace(existing.group)?.groups.includes(group)) {
			this.move_tab_to_group(existing, group, null);
			tab = group.get(address) ?? existing;
		} else {
			const tabs = group.ordered_tabs;
			const selected = group.selected_tab;
			const before = selected ? (tabs[tabs.indexOf(selected) + 1]?.address ?? null) : null;
			tab = group.insert(address, EMPTY_VIEW_JSON, before);
		}
		// any other tab of it — another workspace's, a stale one — lets go after this one holds it
		this.#remove_other_terminal_tabs(address, tab);
		return tab;
	}

	/**
	 * Takes the terminal `id`'s tabs out of their groups — its one, and any
	 * stale one — unremembered: it goes back to the panel (`terminal_move`),
	 * not to the reopen stack. A group it empties closes, unless it's its
	 * workspace's only one.
	 *
	 * @returns whether it had a tab
	 */
	remove_terminal_tab(id: Uuid): boolean {
		if (!this.find_terminal_tab(id)) return false;
		this.#remove_other_terminal_tabs({ kind: 'terminal', id }, null);
		return true;
	}

	#remove_tab_moved_out(tab: EditorTab): void {
		const { group } = tab;
		group.settle_close(tab);
		group.remove_moved_tab(tab.id);
		this.#remove_group_if_empty(group);
	}

	/**
	 * Whether the file at `path` has a tab in any open workspace's group, which
	 * keeps a file the index no longer has.
	 */
	has_file_tab(path: DiskfilePath): boolean {
		return this.groups.some((group) => group.by_path.has(path));
	}

	/** How many tabs show the file at `path`, across every open workspace's groups. */
	count_file_tabs(path: DiskfilePath): number {
		let count = 0;
		for (const group of this.groups) if (group.by_path.has(path)) count++;
		return count;
	}

	/**
	 * Follows a renamed file in the open groups' tabs and reopen stacks
	 * (`EditorGroup.move_path`), and in the parked workspaces' tabs
	 * (`Workspaces.move_parked_path`).
	 */
	move_path(from: DiskfilePath, to: DiskfilePath): void {
		for (const group of this.groups) {
			group.move_path(from, to);
			this.#remove_group_if_empty(group);
		}
		this.app.workspaces.move_parked_path(from, to);
	}

	/**
	 * Closes a tab, now — see `request_close_tab` for the user-facing
	 * close. A draft isn't lost: it's app-level, and the file reopens on it.
	 * A group it empties closes, unless it's its workspace's only one.
	 */
	close_tab(tab: EditorTab): void {
		const { group } = tab;
		if (group.items.by_id.get(tab.id) !== tab) return;
		group.settle_close(tab);
		group.close_tab(tab.id);
		this.#remove_group_if_empty(group);
	}

	/**
	 * Closes a tab as the user asked, like VS Code. A tab whose kind has a
	 * question first (`EditorTabKind.close_question`, such as a draft when it's
	 * the file's last tab) isn't closed yet: it becomes its group's pending
	 * close (`EditorGroup.pending_close_request`), for the user to answer
	 * (`resolve_close`).
	 *
	 * @returns whether the tab closed now: `false` when it asks, or when the tab
	 *   was closed already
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
	 * Answers the pending close of `group`'s tab at `address`
	 * (`request_close_tab`). UI calls the `tab_close_resolve` intent, not this.
	 *
	 * - `save` and `discard` do what they mean for the tab's kind
	 *   (`EditorTabKind.resolve_close`), then close the tab
	 * - `keep` closes it and keeps the draft, for a file whose project isn't open
	 * - `cancel` leaves it open
	 *
	 * A failed save closes nothing and returns why, unless the question was
	 * cancelled meanwhile. Otherwise the result is:
	 *
	 * - `not_asked` when there's nothing to answer
	 * - `kept_open` when cancelled, now or while a save was in flight
	 * - `closed` when the tab closed
	 *
	 * While a save is in flight the tab can close, move to another group, or be
	 * reused for something else. A save that lands then closes nothing more, and
	 * gives `kept_open` if any open group has a tab at `address`.
	 */
	async resolve_close(
		group: EditorGroup,
		address: TabAddress,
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
		const { view_generation } = tab;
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
		// moved to another group, closed, or (a preview tab) reused for something else while a save was
		// in flight: nothing left here to close
		if (group.items.by_id.get(tab.id) !== tab || tab.view_generation !== view_generation) {
			const open = this.groups.some((g) => g.has(address));
			return { ok: true, result: open ? 'kept_open' : 'closed' };
		}
		this.close_tab(tab);
		return { ok: true, result: 'closed' };
	}

	/**
	 * Reopens `group`'s last closed tab whose address isn't open in it, and
	 * selects it (`EditorGroup.reopen_last_closed_tab`). A terminal that went to
	 * another group's tab since leaves that one, since it has one view.
	 *
	 * @returns the tab's address, `null` when there's none to reopen
	 */
	reopen_last_closed_tab(group: EditorGroup): TabAddress | null {
		const tab = group.reopen_last_closed_tab();
		if (!tab) return null;
		const { address } = tab;
		if (address.kind === 'terminal') this.#remove_other_terminal_tabs(address, tab);
		return address;
	}

	/**
	 * Makes a tab permanent and selects it (`EditorGroup.pin_tab`). UI calls the
	 * `tab_pin` intent, not this.
	 */
	pin_tab(tab: EditorTab): void {
		if (tab.group.items.by_id.get(tab.id) !== tab) return;
		tab.group.pin_tab(tab.id);
	}

	/**
	 * Forgets what `address` shows once it's gone — a diskfile that no
	 * longer exists, a deleted chat — in every open group: see
	 * `EditorGroup.remove_address`. A parked workspace keeps its tab: a
	 * closed project's files leave scope this way too, and a parked tab
	 * whose thing is gone says so when it shows.
	 */
	remove_address(address: TabAddress): void {
		for (const group of this.groups) {
			group.remove_address(address);
			this.#remove_group_if_empty(group);
		}
	}

	/**
	 * Makes the preview tab of what was just modified — a file edited, a
	 * chat sent in — permanent, in every group, as VS Code keeps an edited
	 * file's tab.
	 */
	handle_modified(address: TabAddress): void {
		for (const group of this.groups) {
			const tab = group.get(address);
			if (tab && tab.id === group.preview_tab_id) group.promote_preview_to_permanent();
		}
	}
}
