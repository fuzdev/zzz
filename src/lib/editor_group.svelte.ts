// @slop Claude Sonnet 3.7

import {
	array,
	nullable,
	number,
	with_default,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid, Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import {
	EditorTab,
	EditorTabJson,
	to_editor_tab_view_json,
	type EditorTabViewJson
} from './editor_tab.svelte.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { cell_json_schema } from './cell_types.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import type { TabAddress } from './action_specs.ts';
import { tab_address_equals, to_file_tab_address, to_tab_key } from './tab_address.ts';
import { to_editor_tab_kind } from './editor_tab_kinds.ts';

export const EditorGroupJson = cell_json_schema(
	{
		/** The tabs, in no particular order — `tab_order` orders them. */
		items: with_default_fn(array(EditorTabJson), () => []),
		selected_tab_id: with_default(nullable(Uuid), null),
		preview_tab_id: with_default(nullable(Uuid), null),
		tab_order: with_default_fn(array(Uuid), () => []),
		/**
		 * The tabs in the order last selected, newest first, at most
		 * `max_tab_history`. Closing the selected tab selects the first left.
		 */
		recent_tab_ids: with_default_fn(array(Uuid), () => []),
		max_tab_history: with_default(number, 20),
		/**
		 * The group's share of the editor area's width, a fraction — the
		 * workspace's groups' shares sum to 1 (`Workspace.groups`).
		 */
		size: with_default(number, 1)
	},
	'EditorGroup'
);
export type EditorGroupJson = Infer<typeof EditorGroupJson>;
export type EditorGroupJsonInput = InferInput<typeof EditorGroupJson>;

export type EditorGroupOptions = CellOptions<typeof EditorGroupJson>;

/**
 * A tab close waiting on the user — see `EditorGroup.pending_close_request`.
 * Whoever acts on it (e.g. saving first) holds the request and checks
 * `cancelled` before closing, since saving the draft lapses the request.
 */
export interface EditorTabCloseRequest {
	readonly tab: EditorTab;
	/** What the close asks about — a file's draft, by its id (`EditorTabKind.close_question`). */
	readonly question_id: Uuid;
	/** Set by `cancel_close` — the user chose to keep the tab. */
	cancelled: boolean;
}

/**
 * The attribute naming a group's element by the group's id
 * (`EditorGroupView`) — what tells whether the focus is in a group.
 */
export const EDITOR_GROUP_ID_ATTRIBUTE = 'data-editor-group-id';

/**
 * How many closed tabs `EditorGroup` remembers for reopening
 * (`recently_closed_tabs`) — the oldest are forgotten first.
 */
export const EDITOR_GROUP_CLOSED_MAX = 50;

/**
 * An editor group: a strip of tabs with preview behavior. Tabs are keyed by
 * address (`TabAddress`), and an address has at most one tab in a
 * group (`by_key`): opening or previewing an address that's open selects its
 * tab. What each kind of tab holds and asks is `EDITOR_TAB_KINDS`'.
 */
export class EditorGroup extends Cell<typeof EditorGroupJson> {
	selected_tab_id: Uuid | null = $state.raw()!;
	preview_tab_id: Uuid | null = $state.raw()!;
	tab_order: Array<Uuid> = $state()!;
	recent_tab_ids: Array<Uuid> = $state.raw()!;
	max_tab_history: number = $state.raw()!;
	size: number = $state.raw()!;

	/**
	 * Counts the calls that select a tab or close the selected one, the user's
	 * or not, even one that leaves the same tab selected. Setting the JSON isn't
	 * counted. Not reactive and not persisted: a caller compares two reads to
	 * learn whether the selection moved between them, as `Diskfiles` does before
	 * selecting a file it created.
	 */
	get selection_count(): number {
		return this.#selection_count;
	}
	#selection_count = 0;

	/** Sets the selected tab, counting the move (`selection_count`). */
	#set_selected(tab_id: Uuid | null): void {
		this.#selection_count++;
		this.selected_tab_id = tab_id;
	}

	items: IndexedCollection<EditorTab> = new IndexedCollection({
		// a disposed tab can stay in `recently_closed_tabs`, used for its address and view state alone
		dispose_item: (tab) => {
			to_editor_tab_kind(tab.address).release(this.app, tab.address, tab);
			tab.dispose();
		}
	});

	/** The tabs by their address's key (`to_tab_key`). */
	readonly by_key: Map<string, EditorTab> = $derived.by(() => {
		const map: Map<string, EditorTab> = new Map();
		for (const tab of this.items.by_id.values()) map.set(tab.key, tab);
		return map;
	});

	/** The file tabs by their file's path. */
	readonly by_path: Map<DiskfilePath, EditorTab> = $derived.by(() => {
		const map: Map<DiskfilePath, EditorTab> = new Map();
		for (const tab of this.items.by_id.values()) {
			if (tab.path !== null) map.set(tab.path, tab);
		}
		return map;
	});

	/** The tabs in the strip's order: `tab_order`'s, then any it's missing. */
	readonly ordered_tabs: Array<EditorTab> = $derived.by(() => {
		const { by_id } = this.items;
		const result: Array<EditorTab> = [];
		const added_tab_ids: Set<string> = new Set();

		for (const tab_id of this.tab_order) {
			const tab = by_id.get(tab_id);
			if (tab) {
				result.push(tab);
				added_tab_ids.add(tab_id);
			}
		}

		for (const tab of by_id.values()) {
			if (!added_tab_ids.has(tab.id)) {
				result.push(tab);
			}
		}

		return result;
	});

	readonly selected_tab: EditorTab | undefined = $derived(
		this.selected_tab_id ? this.items.by_id.get(this.selected_tab_id) : undefined
	);

	/** The selected tab's file path, `null` when no file's tab is selected. */
	readonly selected_path: DiskfilePath | null = $derived(this.selected_tab?.path ?? null);

	readonly preview_tab: EditorTab | undefined = $derived(
		this.preview_tab_id ? this.items.by_id.get(this.preview_tab_id) : undefined
	);

	readonly recent_tabs: Array<EditorTab> = $derived.by(() => {
		const result: Array<EditorTab> = [];
		for (const tab_id of this.recent_tab_ids) {
			const tab = this.items.by_id.get(tab_id);
			if (tab) result.push(tab); // for now just ignore missing tabs
		}
		return result;
	});

	/** Recently closed tabs for potential reopening, oldest first, at most `EDITOR_GROUP_CLOSED_MAX`. */
	recently_closed_tabs: Array<EditorTab> = $state([]);

	/** The latest tab close asked about — see `pending_close_request`. */
	#pending_close: EditorTabCloseRequest | null = $state.raw(null);

	/**
	 * A close of one of the group's tabs waiting on the user's choice — save,
	 * don't save, or cancel — because its kind asks first, a file's draft
	 * (`EditorArea.request_close_tab`). Lapses on its own once that tab
	 * closes or is reused for something else, or the question is gone (the
	 * draft saved, discarded, …), so a later draft never revives it; a lapsed
	 * request is dropped by the next close or request.
	 */
	readonly pending_close_request: EditorTabCloseRequest | null = $derived.by(() => {
		const request = this.#pending_close;
		if (!request) return null;
		const { tab } = request;
		if (this.items.by_id.get(tab.id) !== tab) return null;
		const question_id = to_editor_tab_kind(tab.address).close_question(this.app, tab.address);
		return question_id === request.question_id ? request : null;
	});

	constructor(options: EditorGroupOptions) {
		super(EditorGroupJson, options);

		this.decoders = {
			// a tab from JSON holds what it shows, as one opened here does
			items: create_collection_decoder(
				() => this.items.clear(),
				(json) => {
					const tab = new EditorTab({ app: this.app, group: this, json });
					this.items.add(tab);
					to_editor_tab_kind(tab.address).hold(this.app, tab.address, tab);
				}
			)
		};

		this.init();
	}

	/**
	 * Closes every tab without remembering them — each lets go of what it
	 * held — then disposes the group. A workspace parked keeps its groups'
	 * JSON (`Workspaces.remove`), not the cells.
	 */
	override dispose(): void {
		this.#pending_close = null;
		const addresses = this.items.values.map((tab) => tab.address);
		this.items.clear();
		for (const address of addresses) to_editor_tab_kind(address).detached(this.app, address);
		super.dispose();
	}

	/**
	 * Asks before closing `tab`, about `question_id` — see `pending_close_request`.
	 * Asked again while it's pending, it keeps the same request, so a cancel
	 * still reaches a save that holds it.
	 */
	ask_close(tab: EditorTab, question_id: Uuid): void {
		const pending = this.pending_close_request;
		if (pending?.tab === tab && pending.question_id === question_id) return;
		this.#pending_close = { tab, question_id, cancelled: false };
	}

	/**
	 * Drops the pending close if it's `tab`'s, or lapsed — called as a tab
	 * closes or is reused, so a later close of another tab doesn't keep a stale question.
	 */
	settle_close(tab: EditorTab): void {
		if (this.#pending_close?.tab === tab || !this.pending_close_request) {
			this.#pending_close = null;
		}
	}

	/** Cancels the pending close, marking its request `cancelled` — see `pending_close_request`. */
	cancel_close(): void {
		if (this.#pending_close) this.#pending_close.cancelled = true;
		this.#pending_close = null;
	}

	/** The tab at `address`, if the group has one. */
	get(address: TabAddress): EditorTab | undefined {
		return this.by_key.get(to_tab_key(address));
	}

	/** Whether the group has a tab at `address`. */
	has(address: TabAddress): boolean {
		return this.by_key.has(to_tab_key(address));
	}

	/** Moves a tab to the front of `recent_tab_ids`, trimming it to `max_tab_history`. */
	#update_tab_history(tab_id: Uuid): void {
		const tab = this.items.by_id.get(tab_id);
		if (!tab) return;

		const updated_history = this.recent_tab_ids.filter((id) => id !== tab_id);

		updated_history.unshift(tab.id);

		if (updated_history.length > this.max_tab_history) {
			updated_history.length = this.max_tab_history;
		}

		this.recent_tab_ids = updated_history;
	}

	/**
	 * The id of the most recently selected tab other than `exclude_id`'s, `null`
	 * when the history (`recent_tab_ids`) has none.
	 */
	find_most_recent_tab(exclude_id: Uuid): Uuid | null {
		for (const recent_tab of this.recent_tabs) {
			if (recent_tab.id !== exclude_id && this.items.by_id.has(recent_tab.id)) {
				return recent_tab.id;
			}
		}
		return null;
	}

	/**
	 * Selects a tab by id, a preview staying one. An id the group doesn't have
	 * leaves no tab selected.
	 */
	select_tab(tab_id: Uuid): void {
		this.#set_selected(tab_id);
		this.#update_tab_history(tab_id);
	}

	/**
	 * Puts a tab after `after_tab_id` in `tab_order`, or at the end when that's
	 * omitted or not found.
	 */
	#position_tab(tab_id: Uuid, after_tab_id?: Uuid | null): void {
		const current_index = this.tab_order.indexOf(tab_id);

		if (current_index !== -1) {
			this.tab_order.splice(current_index, 1);
		}

		if (after_tab_id != null) {
			const target_index = this.tab_order.indexOf(after_tab_id);
			if (target_index !== -1) {
				this.tab_order.splice(target_index + 1, 0, tab_id);
				return;
			}
		}

		this.tab_order.push(tab_id);
	}

	/**
	 * Creates a tab at `address`, which the caller has checked the group has none
	 * at, after the tab `insert_after` or at the end (`#position_tab`).
	 */
	#create_tab(
		address: TabAddress,
		insert_after?: Uuid | null,
		view?: EditorTabViewJson
	): EditorTab {
		const new_tab = new EditorTab({
			app: this.app,
			group: this,
			json: {
				...view,
				id: create_uuid(),
				address
			}
		});

		this.items.add(new_tab);
		to_editor_tab_kind(address).hold(this.app, address, new_tab);
		this.#position_tab(new_tab.id, insert_after);

		return new_tab;
	}

	/**
	 * The tab at `address`, else the preview tab reused to show it, else a new
	 * one after the selected tab. In `permanent` mode the tab returned is made
	 * permanent. In `preview` mode a reused or new one is the preview tab, and
	 * one already at the address stays as it is.
	 *
	 * @returns the tab, with `is_new` `false` for a reused preview tab
	 */
	#get_or_create_tab(
		address: TabAddress,
		create_mode: 'preview' | 'permanent'
	): { tab: EditorTab; is_new: boolean } {
		const existing_tab = this.get(address);
		if (existing_tab) {
			// If opening as permanent and the tab is currently a preview, convert it
			if (create_mode === 'permanent' && existing_tab.id === this.preview_tab_id) {
				this.preview_tab_id = null;
			}
			return { tab: existing_tab, is_new: false };
		}

		// Check if we have a preview tab that could be repurposed
		if (this.preview_tab) {
			const current_preview = this.preview_tab;

			if (create_mode === 'permanent') {
				this.preview_tab_id = null;
			}

			// a close asked about the last address would be live again if the tab came back to it
			this.settle_close(current_preview);

			// the new address held before the old let go; what the tab showed the last address
			// with (its view state) doesn't carry over
			const previous = current_preview.address;
			current_preview.reset_view();
			current_preview.address = address;
			to_editor_tab_kind(address).hold(this.app, address, current_preview);
			to_editor_tab_kind(previous).release(this.app, previous, current_preview);
			this.#notify_if_detached(previous);

			return { tab: current_preview, is_new: false };
		}

		const new_tab = this.#create_tab(address, this.selected_tab_id);

		if (create_mode === 'preview') {
			this.preview_tab_id = new_tab.id;
		}

		return { tab: new_tab, is_new: true };
	}

	/**
	 * Opens `address` in the preview tab and selects it — an address with a
	 * tab already selects that tab. A preview tab showing something else is
	 * reused, moving after the tab that was selected. With no preview tab, a new
	 * one opens after the selected tab.
	 */
	preview(address: TabAddress): EditorTab {
		const previously_selected_id = this.selected_tab_id;
		const previous_preview = this.preview_tab?.address;
		const { tab, is_new } = this.#get_or_create_tab(address, 'preview');

		this.#set_selected(tab.id);
		this.#update_tab_history(tab.id);

		// Only reposition if we're reusing a preview tab for a DIFFERENT address
		if (
			!is_new &&
			tab.id === this.preview_tab_id &&
			(previous_preview === undefined || !tab_address_equals(previous_preview, address)) &&
			previously_selected_id &&
			previously_selected_id !== tab.id
		) {
			this.#position_tab(tab.id, previously_selected_id);
		}

		return tab;
	}

	/**
	 * Opens `address` in a permanent tab and selects it — an address with a tab
	 * already selects that tab, made permanent. A preview tab showing something
	 * else is reused where it is, and becomes permanent. With no preview tab, a
	 * new one opens after the selected tab.
	 */
	open(address: TabAddress): EditorTab {
		const { tab } = this.#get_or_create_tab(address, 'permanent');

		this.#set_selected(tab.id);
		this.#update_tab_history(tab.id);

		return tab;
	}

	/**
	 * Opens `address` as a permanent tab carrying `view` — a tab moved or
	 * split in from another group (`EditorArea.move_tab_to_group`,
	 * `Workspace.split_group`) — in front of the tab at `before`, or at the
	 * end for `null` (or a `before` the group doesn't have), and selects it.
	 * An address with a tab here already selects that tab, as `open` does,
	 * and keeps its own place and view. The preview tab isn't reused.
	 */
	insert(address: TabAddress, view: EditorTabViewJson, before: TabAddress | null): EditorTab {
		const existing = this.get(address);
		if (existing) {
			if (existing.id === this.preview_tab_id) this.preview_tab_id = null;
			this.select_tab(existing.id);
			return existing;
		}
		const tab = this.#create_tab(address, undefined, view);
		this.move_tab(address, before);
		this.select_tab(tab.id);
		return tab;
	}

	/**
	 * The closed tabs `from` remembers, taken onto the top of this group's
	 * reopen stack — what a group closing as it empties leaves its neighbor
	 * (`Workspace.remove_group_if_empty`), so the next reopen brings back the
	 * tab whose close emptied it.
	 *
	 * @mutates this.recently_closed_tabs
	 * @mutates from.recently_closed_tabs - emptied
	 */
	adopt_recently_closed(from: EditorGroup): void {
		this.#push_recently_closed(from.recently_closed_tabs.splice(0));
	}

	/** Makes the preview tab permanent. `false` when there's none. */
	promote_preview_to_permanent(): boolean {
		if (this.preview_tab_id) {
			this.preview_tab_id = null;
			return true;
		}
		return false;
	}

	/**
	 * Closes a tab by id, remembering it for a reopen (`recently_closed_tabs`).
	 * If it was selected, the most recently selected tab left is selected, else
	 * the next in the strip, else the previous. An emptied group stays open:
	 * `EditorArea.close_tab` closes it too.
	 */
	close_tab(tab_id: Uuid): void {
		this.#remove_tab(tab_id, true);
	}

	/**
	 * Takes a tab out of the group without remembering it for a reopen, such as
	 * one moved to another group or a terminal sent back to the panel. The
	 * selection moves as with `close_tab`. For a move, the caller opens it in
	 * the other group first, so what it shows is never let go.
	 */
	remove_moved_tab(tab_id: Uuid): void {
		this.#remove_tab(tab_id, false);
	}

	#remove_tab(tab_id: Uuid, remember: boolean): void {
		const tab_to_close = this.items.by_id.get(tab_id);
		if (!tab_to_close) return;

		const was_selected = tab_id === this.selected_tab_id;
		const was_preview = tab_id === this.preview_tab_id;

		if (was_selected) {
			// First try to select the most recently used tab
			const recent_tab_id = this.find_most_recent_tab(tab_id);
			if (recent_tab_id) {
				this.#set_selected(recent_tab_id);
			} else {
				// Fall back to simple next/previous logic if no history
				const tab_index = this.tab_order.indexOf(tab_id);

				// Try to select the next tab first
				if (tab_index !== -1 && tab_index < this.tab_order.length - 1) {
					this.#set_selected(this.tab_order[tab_index + 1]!); // bounds check guarantees
				}
				// If no next tab, try to select the previous tab
				else if (tab_index > 0) {
					this.#set_selected(this.tab_order[tab_index - 1]!); // bounds check guarantees
				} else {
					this.#set_selected(null);
				}
			}
		}

		if (remember) this.#push_recently_closed([tab_to_close]);

		this.tab_order = this.tab_order.filter((id) => id !== tab_id);
		this.items.remove(tab_id);

		this.recent_tab_ids = this.recent_tab_ids.filter((id) => id !== tab_id);

		if (was_preview) {
			this.preview_tab_id = null;
		}

		this.#notify_if_detached(tab_to_close.address);
	}

	/**
	 * Adds closed tabs to the reopen stack (`recently_closed_tabs`), the last of
	 * them to be reopened first, forgetting the oldest past
	 * `EDITOR_GROUP_CLOSED_MAX`.
	 */
	#push_recently_closed(closed: Array<EditorTab>): void {
		this.recently_closed_tabs.push(...closed);
		const excess = this.recently_closed_tabs.length - EDITOR_GROUP_CLOSED_MAX;
		if (excess > 0) this.recently_closed_tabs.splice(0, excess);
	}

	/**
	 * Tells the tab's kind when the group has no tab at `address` left — so a
	 * file's cell kept for its tab (deleted on disk, or uncovered) can be
	 * released.
	 */
	#notify_if_detached(address: TabAddress): void {
		if (!this.has(address)) {
			to_editor_tab_kind(address).detached(this.app, address);
		}
	}

	/**
	 * Pins a tab by id: makes it permanent if it's the preview tab, and selects it.
	 * No-op for an unknown tab.
	 */
	pin_tab(tab_id: Uuid): void {
		if (!this.items.by_id.has(tab_id)) return;
		if (tab_id === this.preview_tab_id) {
			this.preview_tab_id = null;
		}
		this.select_tab(tab_id);
	}

	/**
	 * Moves the tab at `address` in front of the tab at `before_address`, or to
	 * the end for `null` — addressed, not indexed, so the move means the same
	 * whatever else moved meanwhile.
	 *
	 * @returns whether both tabs exist and the order changed
	 */
	move_tab(address: TabAddress, before_address: TabAddress | null): boolean {
		const tab = this.get(address);
		if (!tab) return false;
		const before = before_address === null ? null : this.get(before_address);
		if (before === undefined || before === tab) return false;
		// the visible order, which `tab_order` may lag (a tab missing from it)
		const current = this.ordered_tabs.map((t) => t.id);
		const order = current.filter((id) => id !== tab.id);
		const index = before === null ? order.length : order.indexOf(before.id);
		order.splice(index, 0, tab.id);
		if (order.every((id, i) => id === current[i])) return false;
		this.tab_order = order;
		return true;
	}

	/**
	 * Reopens the most recently closed tab whose address isn't open, as a
	 * permanent tab at the end of the strip with the view state it closed with
	 * (`to_editor_tab_view_json`), and selects it. Like VS Code's "reopen closed editor", a
	 * closed tab whose address is open again is skipped and dropped, so a
	 * reopen never duplicates a tab.
	 *
	 * @returns the reopened tab, or `null` when there's none to reopen
	 */
	reopen_last_closed_tab(): EditorTab | null {
		let closed_tab: EditorTab | undefined;
		while ((closed_tab = this.recently_closed_tabs.pop())) {
			if (this.has(closed_tab.address)) continue;
			const new_tab = this.#create_tab(
				closed_tab.address,
				undefined,
				to_editor_tab_view_json(closed_tab)
			);
			this.select_tab(new_tab.id);
			return new_tab;
		}
		return null;
	}

	/**
	 * Removes every trace of what `address` shows once it's gone — a
	 * forgotten file, a deleted chat: closes its tab (selection moves as with
	 * `close_tab`) and drops the address from the reopen stack, so a reopen
	 * can't resurrect a tab pointing at it. The browser's history keeps its
	 * entry: going back to it opens a tab saying it's gone.
	 */
	remove_address(address: TabAddress): void {
		const tab = this.get(address);
		if (tab) this.close_tab(tab.id);

		this.recently_closed_tabs = this.recently_closed_tabs.filter(
			(closed) => !tab_address_equals(closed.address, address)
		);
	}

	/**
	 * Follows a renamed file from `from` to `to`: its tab keeps its id, place,
	 * preview state, and selection with the new path, its hold moving with it
	 * (the new path held before the old let go, so the cell is never
	 * unheld); the reopen stack names the new path. With a tab at `to` already, the
	 * one at `from` closes instead.
	 */
	move_path(from: DiskfilePath, to: DiskfilePath): void {
		const from_address = to_file_tab_address(from);
		const to_address = to_file_tab_address(to);
		const tab = this.get(from_address);
		// never two tabs on one path — the caller refuses this, so it's a guard: the tab already
		// there shows the file
		if (tab && this.has(to_address)) {
			this.close_tab(tab.id);
		} else if (tab) {
			tab.address = to_address;
			const kind = to_editor_tab_kind(to_address);
			kind.hold(this.app, to_address, tab);
			kind.release(this.app, from_address, tab);
		}
		for (const closed of this.recently_closed_tabs) {
			if (tab_address_equals(closed.address, from_address)) closed.address = to_address;
		}
	}

	/**
	 * Closes all tabs. Like VS Code's "close all editors", they join the
	 * reopen stack on top of the earlier closed tabs — pushed last-to-first,
	 * so reopening them one by one restores their order.
	 */
	close_all_tabs(): void {
		const closed = this.ordered_tabs;

		this.#push_recently_closed([...closed].reverse());

		this.#set_selected(null);
		this.preview_tab_id = null;
		this.tab_order = [];
		this.recent_tab_ids = [];

		const addresses = this.items.values.map((tab) => tab.address);
		this.items.clear();
		for (const address of addresses) {
			this.#notify_if_detached(address);
		}
	}
}
