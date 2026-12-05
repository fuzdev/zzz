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
import { untrack } from 'svelte';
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
import type { EditorTabAddress } from './action_specs.ts';
import { to_prepended_list } from './list_helpers.ts';
import { tab_address_equals, to_file_tab_address, to_tab_key } from './tab_address.ts';
import { to_editor_tab_kind } from './editor_tab_kinds.ts';

export const EditorGroupJson = cell_json_schema(
	{
		/** The tabs, in no particular order — `tab_order` orders them. */
		items: with_default_fn(array(EditorTabJson), () => []),
		selected_tab_id: with_default(nullable(Uuid), null),
		preview_tab_id: with_default(nullable(Uuid), null),
		tab_order: with_default_fn(array(Uuid), () => []),
		/** Tracks recently accessed tabs for better tab selection when closing tabs. */
		recent_tab_ids: with_default_fn(array(Uuid), () => []),
		/** Maximum number of tabs to track in access history. */
		max_tab_history: with_default(number, 20)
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
 * How many closed tabs `EditorGroup` remembers for reopening
 * (`recently_closed_tabs`) — the oldest are forgotten first.
 */
export const EDITOR_GROUP_CLOSED_MAX = 50;

/** How many addresses each of `back` and `forward` remembers. */
export const EDITOR_GROUP_HISTORY_MAX = 50;

/**
 * An editor group: a strip of tabs with preview behavior. Tabs are keyed by
 * address (`EditorTabAddress`), and an address has at most one tab in a
 * group (`by_key`): opening, previewing, reopening, and navigating back to
 * an address that's open select its tab. What each kind of tab holds and
 * asks is `EDITOR_TAB_KINDS`'.
 */
export class EditorGroup extends Cell<typeof EditorGroupJson> {
	selected_tab_id: Uuid | null = $state.raw()!;
	preview_tab_id: Uuid | null = $state.raw()!;
	tab_order: Array<Uuid> = $state()!;
	recent_tab_ids: Array<Uuid> = $state.raw()!;
	max_tab_history: number = $state.raw()!;

	items: IndexedCollection<EditorTab> = new IndexedCollection({
		// closed tabs kept in `recently_closed_tabs` are only read for their address and view state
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

	/**
	 * Ordered array of tabs derived directly from tab_order.
	 * Includes tabs in the explicit order plus any tabs not yet in the order.
	 */
	readonly ordered_tabs: Array<EditorTab> = $derived.by(() => {
		const { by_id } = this.items;
		const result: Array<EditorTab> = [];
		// Track which tabs have been added to avoid duplicates
		const added_tab_ids: Set<string> = new Set();

		// First pass: add tabs in the explicit order from tab_order
		for (const tab_id of this.tab_order) {
			const tab = by_id.get(tab_id);
			if (tab) {
				result.push(tab);
				added_tab_ids.add(tab_id);
			}
		}

		// Second pass: add any tabs not yet included
		for (const tab of by_id.values()) {
			if (!added_tab_ids.has(tab.id)) {
				result.push(tab);
			}
		}

		return result;
	});

	/** The currently selected tab. */
	readonly selected_tab: EditorTab | undefined = $derived(
		this.selected_tab_id ? this.items.by_id.get(this.selected_tab_id) : undefined
	);

	/** The selected tab's file path, `null` when no file's tab is selected. */
	readonly selected_path: DiskfilePath | null = $derived(this.selected_tab?.path ?? null);

	/** The preview tab, if any. */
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

	/**
	 * Back / forward navigation, by address, newest first: each tab the
	 * selection left (`back`) or went back from (`forward`), at most
	 * `EDITOR_GROUP_HISTORY_MAX` each. An address whose tab closed stays —
	 * going back to it previews it again. Kept here, not by the editor's nav
	 * component, so it survives the component remounting per tab.
	 */
	back: ReadonlyArray<EditorTabAddress> = $state.raw([]);
	forward: ReadonlyArray<EditorTabAddress> = $state.raw([]);

	/**
	 * The address the history last recorded as selected — kept when the
	 * selection clears, so the next tab selected steps away from it.
	 */
	#history_current: EditorTabAddress | null = $state.raw(null);

	/**
	 * Whether `go_back` has somewhere to go: an entry that isn't the current
	 * address, which a step skips — so a history holding only the last
	 * selected address, its tab closed, offers no step.
	 */
	readonly can_go_back: boolean = $derived(
		this.back.some((address) => !this.#is_history_current(address))
	);

	/** Whether `go_forward` has somewhere to go — see `can_go_back`. */
	readonly can_go_forward: boolean = $derived(
		this.forward.some((address) => !this.#is_history_current(address))
	);

	/** Set while `go_back` / `go_forward` select, so they don't record a new step. */
	#navigating = false;

	/** The latest tab close asked about — see `pending_close_request`. */
	#pending_close: EditorTabCloseRequest | null = $state.raw(null);

	/**
	 * A close of one of the group's tabs waiting on the user's choice — save,
	 * don't save, or cancel — because its kind asks first, a file's draft
	 * (`DiskfilesEditor.request_close_tab`). Lapses on its own once that tab
	 * closes or the question is gone (the draft saved, discarded, …), so a
	 * later draft never revives it; a lapsed request is dropped by the next
	 * close or request.
	 */
	readonly pending_close_request: EditorTabCloseRequest | null = $derived.by(() => {
		const request = this.#pending_close;
		if (!request) return null;
		const { tab } = request;
		if (this.items.by_id.get(tab.id) !== tab) return null;
		const question_id = to_editor_tab_kind(tab.address).close_question(this.app, tab.address);
		return question_id === request.question_id ? request : null;
	});

	/** The tab `pending_close_request` asks about. */
	readonly pending_close_tab: EditorTab | undefined = $derived(this.pending_close_request?.tab);

	/** The id of `pending_close_tab`. */
	readonly pending_close_tab_id: Uuid | null = $derived(this.pending_close_tab?.id ?? null);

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
	 * Asks before closing `tab`, about `question_id` — see
	 * `pending_close_request`.
	 */
	ask_close(tab: EditorTab, question_id: Uuid): void {
		this.#pending_close = { tab, question_id, cancelled: false };
	}

	/**
	 * Drops the pending close if it's `tab`'s, or lapsed — called as a tab
	 * closes, so a later close of another tab doesn't keep a stale question.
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

	#is_history_current(address: EditorTabAddress): boolean {
		const current = this.#history_current;
		return current !== null && tab_address_equals(current, address);
	}

	/** The tab at `address`, if the group has one. */
	get(address: EditorTabAddress): EditorTab | undefined {
		return this.by_key.get(to_tab_key(address));
	}

	/** Whether the group has a tab at `address`. */
	has(address: EditorTabAddress): boolean {
		return this.by_key.has(to_tab_key(address));
	}

	/**
	 * Updates the tab access history when a tab is selected.
	 * Moves the selected tab to the front of the history.
	 */
	#update_tab_history(tab_id: Uuid): void {
		const tab = this.items.by_id.get(tab_id);
		if (!tab) return;

		// Remove the tab from its current position in history if it exists
		const updated_history = this.recent_tab_ids.filter((id) => id !== tab_id);

		// Add the tab to the front of the history
		updated_history.unshift(tab.id);

		// Trim the history to the maximum length
		if (updated_history.length > this.max_tab_history) {
			updated_history.length = this.max_tab_history;
		}

		this.recent_tab_ids = updated_history;
	}

	/**
	 * Returns the most recently accessed tab id that still exists,
	 * excluding the specified tab id.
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
	 * Sets the selected tab.
	 */
	select_tab(tab_id: Uuid): void {
		this.selected_tab_id = tab_id;
		this.#update_tab_history(tab_id);
		this.#record_selection();
	}

	/**
	 * Records a change of the selected address in the back / forward
	 * history: the address left joins `back` and `forward` clears, as in a
	 * browser — unless `go_back` / `go_forward` is selecting. Called after
	 * every change of the selection, so a preview tab reused for another
	 * address counts as a move. A selection cleared (no tab left) records
	 * nothing: the next tab selected steps away from the last one.
	 */
	#record_selection(): void {
		untrack(() => {
			const address = this.selected_tab?.address ?? null;
			if (address === null || this.#is_history_current(address)) return;
			if (this.#history_current !== null && !this.#navigating) {
				this.back = to_prepended_list(
					[...this.back],
					this.#history_current,
					EDITOR_GROUP_HISTORY_MAX
				);
				this.forward = [];
			}
			this.#history_current = address;
		});
	}

	/**
	 * Goes back to the address the selection last left: selects its tab, or
	 * previews it if its tab closed.
	 *
	 * @returns the address gone back to, `null` with nowhere to go
	 */
	go_back(): EditorTabAddress | null {
		return this.#step('back');
	}

	/**
	 * Goes forward again after `go_back`.
	 *
	 * @returns the address gone forward to, `null` with nowhere to go
	 */
	go_forward(): EditorTabAddress | null {
		return this.#step('forward');
	}

	#step(direction: 'back' | 'forward'): EditorTabAddress | null {
		const from = direction === 'back' ? [...this.back] : [...this.forward];
		const current = this.#history_current;
		// an address that's the current one again (after removals) is skipped
		let target = from.shift();
		while (target !== undefined && this.#is_history_current(target)) target = from.shift();
		if (target === undefined) {
			// only entries equal to the current address were left: drop them
			if (direction === 'back') this.back = from;
			else this.forward = from;
			return null;
		}
		const to = direction === 'back' ? this.forward : this.back;
		const next_to =
			current === null ? [...to] : to_prepended_list([...to], current, EDITOR_GROUP_HISTORY_MAX);
		if (direction === 'back') {
			this.back = from;
			this.forward = next_to;
		} else {
			this.forward = from;
			this.back = next_to;
		}
		this.#navigating = true;
		try {
			const tab = this.get(target);
			if (tab) {
				this.select_tab(tab.id);
			} else {
				this.preview(target);
			}
		} finally {
			this.#navigating = false;
		}
		return target;
	}

	/**
	 * Positions a tab after another tab in the order.
	 * If no reference tab is provided, or it's not found, appends to the end.
	 */
	#position_tab(tab_id: Uuid, after_tab_id?: Uuid | null): void {
		// Find the current position of the tab
		const current_index = this.tab_order.indexOf(tab_id);

		// Remove tab from its current position if it exists
		if (current_index !== -1) {
			this.tab_order.splice(current_index, 1);
		}

		// If after_tab_id is provided and exists, insert after it
		if (after_tab_id != null) {
			const target_index = this.tab_order.indexOf(after_tab_id);
			if (target_index !== -1) {
				this.tab_order.splice(target_index + 1, 0, tab_id);
				return;
			}
		}

		// If after_tab_id is null or not found, append to end
		this.tab_order.push(tab_id);
	}

	/**
	 * Creates a new tab at `address`.
	 * If insert_after is provided, the new tab will be positioned after that tab in the order.
	 */
	#create_tab(
		address: EditorTabAddress,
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
	 * Finds the tab at `address` or creates one.
	 * If create_mode is "preview", the tab will be a preview tab.
	 * If create_mode is "permanent", any preview tab will be repurposed.
	 * Returns the tab and whether it was newly created.
	 */
	#get_or_create_tab(
		address: EditorTabAddress,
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

			// For preview mode, reuse the preview tab
			// For permanent mode, convert the preview tab to permanent
			if (create_mode === 'permanent') {
				this.preview_tab_id = null;
			}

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

		// Create a new tab positioned after the selected tab
		const new_tab = this.#create_tab(address, this.selected_tab_id);

		// Set preview status based on mode
		if (create_mode === 'preview') {
			this.preview_tab_id = new_tab.id;
		}

		return { tab: new_tab, is_new: true };
	}

	/**
	 * Opens `address` in the preview tab and selects it — an address with a
	 * tab already selects that tab.
	 */
	preview(address: EditorTabAddress): EditorTab {
		const previously_selected_id = this.selected_tab_id;
		const previous_preview = this.preview_tab?.address;
		const { tab, is_new } = this.#get_or_create_tab(address, 'preview');

		// Select the tab
		this.selected_tab_id = tab.id;
		this.#update_tab_history(tab.id);
		this.#record_selection();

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
	 * Opens `address` in a permanent tab (not preview) and selects it. A
	 * preview tab at the address is promoted to permanent.
	 */
	open(address: EditorTabAddress): EditorTab {
		const { tab } = this.#get_or_create_tab(address, 'permanent');

		// Select the tab
		this.selected_tab_id = tab.id;
		this.#update_tab_history(tab.id);
		this.#record_selection();

		return tab;
	}

	/**
	 * Promotes the current preview tab to a permanent tab.
	 * @returns true if a tab was promoted, false otherwise
	 */
	promote_preview_to_permanent(): boolean {
		if (this.preview_tab_id) {
			this.preview_tab_id = null;
			return true;
		}
		return false;
	}

	/**
	 * Closes a tab by id.
	 */
	close_tab(tab_id: Uuid): void {
		const tab_to_close = this.items.by_id.get(tab_id);
		if (!tab_to_close) return;

		const was_selected = tab_id === this.selected_tab_id;
		const was_preview = tab_id === this.preview_tab_id;

		// Find a new tab to select if needed
		if (was_selected) {
			// First try to select the most recently used tab
			const recent_tab_id = this.find_most_recent_tab(tab_id);
			if (recent_tab_id) {
				this.selected_tab_id = recent_tab_id;
			} else {
				// Fall back to simple next/previous logic if no history
				const tab_index = this.tab_order.indexOf(tab_id);

				// Try to select the next tab first
				if (tab_index !== -1 && tab_index < this.tab_order.length - 1) {
					this.selected_tab_id = this.tab_order[tab_index + 1]!; // bounds check guarantees
				}
				// If no next tab, try to select the previous tab
				else if (tab_index > 0) {
					this.selected_tab_id = this.tab_order[tab_index - 1]!; // bounds check guarantees
				}
				// If no tabs left, set to null
				else {
					this.selected_tab_id = null;
				}
			}
		}

		// Store a copy for reopening later
		this.#push_recently_closed([tab_to_close]);

		// Remove tab from collections and state
		this.tab_order = this.tab_order.filter((id) => id !== tab_id);
		this.items.remove(tab_id);

		// Remove from access history
		this.recent_tab_ids = this.recent_tab_ids.filter((id) => id !== tab_id);

		// Update state flags
		if (was_preview) {
			this.preview_tab_id = null;
		}

		this.#record_selection();
		this.#notify_if_detached(tab_to_close.address);
	}

	/**
	 * Adds closed tabs to the reopen stack (`recently_closed_tabs`, the last
	 * reopened first), forgetting the oldest past `EDITOR_GROUP_CLOSED_MAX`.
	 */
	#push_recently_closed(closed: Array<EditorTab>): void {
		this.recently_closed_tabs.push(...closed);
		const excess = this.recently_closed_tabs.length - EDITOR_GROUP_CLOSED_MAX;
		if (excess > 0) this.recently_closed_tabs.splice(0, excess);
	}

	/**
	 * Tells the tab's kind when an address has no tab left — so a file's
	 * cell kept for its tab (deleted on disk, or uncovered) can be released.
	 */
	#notify_if_detached(address: EditorTabAddress): void {
		if (!this.has(address)) {
			to_editor_tab_kind(address).detached(this.app, address);
		}
	}

	/**
	 * Opens a tab by id: makes it permanent if it's the preview tab, and selects it.
	 * No-op for an unknown tab.
	 */
	open_tab(tab_id: Uuid): void {
		if (!this.items.by_id.has(tab_id)) return;
		if (tab_id === this.preview_tab_id) {
			this.preview_tab_id = null;
		}
		this.select_tab(tab_id);
	}

	/**
	 * Moves the tab at `address` in front of the tab at `before`, or to the
	 * end for `null` — addressed, not indexed, so the move means the same
	 * whatever else moved meanwhile.
	 *
	 * @returns whether both tabs exist and the order changed
	 */
	move_tab(address: EditorTabAddress, before_address: EditorTabAddress | null): boolean {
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
	 * permanent tab with the view state it closed with (`to_editor_tab_view_json`),
	 * and selects it. Like VS Code's "reopen closed editor", a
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
	 * Removes every trace of a file that's forgotten: closes its tab
	 * (selection moves as with `close_tab`) and drops its address from the
	 * reopen and back-navigation history, so neither can resurrect a tab
	 * pointing at it.
	 */
	remove_diskfile(path: DiskfilePath): void {
		const address = to_file_tab_address(path);
		const tab = this.get(address);
		if (tab) this.close_tab(tab.id);

		const is_other = (a: EditorTabAddress): boolean => !tab_address_equals(a, address);
		this.recently_closed_tabs = this.recently_closed_tabs.filter((tab) => is_other(tab.address));
		this.back = this.back.filter(is_other);
		this.forward = this.forward.filter(is_other);
		if (this.#is_history_current(address)) this.#history_current = null;
	}

	/**
	 * Follows a renamed file from `from` to `to`: its tab keeps its id, place,
	 * preview state, and selection with the new path, its hold moving with it
	 * (the new path held before the old let go, so the cell is never
	 * unheld); the reopen stack and back / forward history name the new
	 * path. The caller (`Diskfiles`) refuses a rename onto a path that has a
	 * tab already.
	 *
	 * @mutates this - the tab's address, `recently_closed_tabs`, `back`, `forward`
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
		const follow = (a: EditorTabAddress): EditorTabAddress =>
			tab_address_equals(a, from_address) ? to_address : a;
		if (this.back.some((a) => tab_address_equals(a, from_address))) {
			this.back = this.back.map(follow);
		}
		if (this.forward.some((a) => tab_address_equals(a, from_address))) {
			this.forward = this.forward.map(follow);
		}
		if (this.#is_history_current(from_address)) this.#history_current = to_address;
	}

	/**
	 * Closes all tabs. Like VS Code's "close all editors", they join the
	 * reopen stack on top of the earlier closed tabs — pushed last-to-first,
	 * so reopening them one by one restores their order.
	 */
	close_all_tabs(): void {
		const closed = this.ordered_tabs;

		// Store all tabs for potential reopening
		this.#push_recently_closed([...closed].reverse());

		// Clear all state
		this.selected_tab_id = null;
		this.preview_tab_id = null;
		this.tab_order = [];
		this.recent_tab_ids = [];

		// Clear all tabs
		const addresses = this.items.values.map((tab) => tab.address);
		this.items.clear();
		for (const address of addresses) {
			this.#notify_if_detached(address);
		}
	}
}
