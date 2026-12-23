import {
	array,
	boolean,
	nullable,
	number,
	object,
	string,
	with_default,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { SvelteSet } from 'svelte/reactivity';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import { DiskfileDirectoryPath, DiskfileExplorerMode } from './diskfile_types.ts';
import { SidebarViewName, type PaneName, type TabAddress } from './action_specs.ts';
import { EditorGroup, EditorGroupJson } from './editor_group.svelte.ts';
import { to_editor_tab_view_json } from './editor_tab.svelte.ts';
import { create_collection_decoder, HANDLED } from './cell_helpers.ts';
import type { DiskfileTreeExpansion } from './diskfile_tree_state.svelte.ts';

/**
 * A pane's size in CSS pixels — a side pane's width, the panel's height:
 * what it starts at, and the bounds a resize is clamped to.
 */
export interface PaneSizeBounds {
	readonly initial: number;
	readonly min: number;
	readonly max: number;
}

/** The frame's panes' sizes (`pane_resize`), in CSS pixels. */
export const PANE_SIZES: Readonly<Record<PaneName, PaneSizeBounds>> = {
	sidebar: { initial: 300, min: 160, max: 640 },
	auxbar: { initial: 260, min: 200, max: 640 },
	panel: { initial: 280, min: 100, max: 1200 }
};

/** Empties `set` and fills it with `values`. */
const replace_set = (set: SvelteSet<string>, values: ReadonlyArray<string>): void => {
	set.clear();
	for (const value of values) set.add(value);
};

/** Clamp `size` to `pane`'s bounds, rounded to a whole pixel; a non-finite size is the pane's initial size. */
export const clamp_pane_size = (pane: PaneName, size: number): number => {
	const { initial, min, max } = PANE_SIZES[pane];
	if (!Number.isFinite(size)) return initial;
	return Math.min(max, Math.max(min, Math.round(size)));
};

/** One of the frame's panes: whether it shows, and its size — a side pane's width, the panel's height. */
export const WorkspacePaneJson = object({ show: boolean, size: number });
export type WorkspacePaneJson = Infer<typeof WorkspacePaneJson>;

/** The frame's panes, by name — see `PANE_SIZES` for the sizes' bounds. */
export const WorkspacePanesJson = object({
	sidebar: WorkspacePaneJson,
	auxbar: WorkspacePaneJson,
	panel: WorkspacePaneJson
});
export type WorkspacePanesJson = Infer<typeof WorkspacePanesJson>;

/**
 * What the explorer tree's last collapse-all closed, which expanding all
 * restores — see `DiskfileTreeState.collapse_all`.
 */
export const WorkspaceTreeExpansionJson = object({
	/** The expanded folders, by path with a trailing `/`. */
	expanded: array(string),
	/** The collapsed roots. */
	collapsed_roots: array(string)
});
export type WorkspaceTreeExpansionJson = Infer<typeof WorkspaceTreeExpansionJson>;

/** The panes a new workspace starts with: the sidebar shown, the auxbar and the panel hidden. */
export const create_workspace_panes_default = (): WorkspacePanesJson => ({
	sidebar: { show: true, size: PANE_SIZES.sidebar.initial },
	auxbar: { show: false, size: PANE_SIZES.auxbar.initial },
	panel: { show: false, size: PANE_SIZES.panel.initial }
});

/**
 * The least share of the editor area's row a group's resize leaves it or its
 * neighbor (`Workspace.resize_group`).
 */
export const EDITOR_GROUP_SIZE_MIN = 0.1;

/**
 * Scales the groups' shares to sum to 1 — a group with no usable share
 * (zero, negative, not finite) taking an even one first.
 *
 * @mutates groups - each group's `size`
 */
export const normalize_group_sizes = (groups: ReadonlyArray<{ size: number }>): void => {
	if (!groups.length) return;
	const even = 1 / groups.length;
	for (const group of groups) {
		if (!(Number.isFinite(group.size) && group.size > 0)) group.size = even;
	}
	const total = groups.reduce((sum, group) => sum + group.size, 0);
	if (Math.abs(total - 1) < 1e-9) return;
	for (const group of groups) group.size /= total;
};

export const WorkspaceJson = cell_json_schema(
	{
		/** The project's root, `null` for the window with no project open. */
		root: with_default(nullable(DiskfileDirectoryPath), null),
		/** Whether the nav, the frame's icon rail, shows. */
		show_nav: with_default(boolean, true),
		panes: with_default_fn(WorkspacePanesJson, create_workspace_panes_default),
		/** The view the sidebar shows. */
		sidebar_view: with_default(SidebarViewName, 'files'),
		/** Whether file views show their details drawer, shared by every file. */
		show_diskfile_details: with_default(boolean, true),
		/** Whether diffs show the two versions side by side, shared by every diff. */
		diff_split: with_default(boolean, false),
		/** Whether the file explorer shows a list or a tree. */
		explorer_mode: with_default(DiskfileExplorerMode, 'tree'),
		/** The panel's shown terminal, by its cell's id — see `Terminals.active`. */
		active_terminal_id: with_default(nullable(Uuid), null),
		/** The editor area's groups, left to right. */
		groups: with_default_fn(array(EditorGroupJson), () => []),
		/** The group tabs open in and the tab intents address by default, by id — see `Workspace.active_group`. */
		active_group_id: with_default(nullable(Uuid), null),
		/** The explorer tree's expanded folders, by path with a trailing `/`. */
		tree_expanded: with_default_fn(array(string), () => []),
		/** The explorer tree's collapsed roots. */
		tree_collapsed_roots: with_default_fn(array(string), () => []),
		/** What the explorer tree's last collapse-all closed — see `DiskfileTreeState.collapse_all`. */
		tree_collapsed_all: with_default(nullable(WorkspaceTreeExpansionJson), null),
		/** The explorer tree's active row's `key` — see `DiskfileTreeState.active_key`. */
		tree_active_key: with_default(nullable(string), null)
	},
	'Workspace'
);
export type WorkspaceJson = Infer<typeof WorkspaceJson>;
export type WorkspaceJsonInput = InferInput<typeof WorkspaceJson>;

export interface WorkspaceOptions extends CellOptions<typeof WorkspaceJson> {}

/**
 * One project's window state — its layout, its editor groups and their
 * tabs, its explorer tree's state, and its panel's shown terminal — so
 * switching project swaps all of it. `Workspaces` saves it for the account, and parks a
 * closed project's as JSON for its reopen.
 */
export class Workspace extends Cell<typeof WorkspaceJson> {
	root: DiskfileDirectoryPath | null = $state.raw()!;
	show_nav: boolean = $state.raw()!;
	panes: WorkspacePanesJson = $state()!; // $state because each pane's fields are set in place
	sidebar_view: SidebarViewName = $state.raw()!;
	show_diskfile_details: boolean = $state.raw()!;
	diff_split: boolean = $state.raw()!;
	explorer_mode: DiskfileExplorerMode = $state.raw()!;
	active_terminal_id: Uuid | null = $state.raw()!;
	active_group_id: Uuid | null = $state.raw()!;

	/**
	 * The editor area's groups, left to right — never empty (the constructor
	 * makes the first), each sized by its share of the row
	 * (`EditorGroup.size`, the shares summing to 1).
	 */
	groups: Array<EditorGroup> = $state([]);

	/** The group `active_group_id` names, else the first. */
	readonly active_group: EditorGroup = $derived(
		this.groups.find((group) => group.id === this.active_group_id) ?? this.groups[0]!
	);

	/**
	 * The explorer tree's expanded folders, by path with a trailing `/` —
	 * see `DiskfileTreeState.expanded`.
	 */
	readonly tree_expanded: SvelteSet<string> = new SvelteSet();

	/** The explorer tree's collapsed roots — see `DiskfileTreeState.collapsed_roots`. */
	readonly tree_collapsed_roots: SvelteSet<string> = new SvelteSet();

	/**
	 * What the explorer tree's last collapse-all closed, which expanding all
	 * restores — see `DiskfileTreeState.collapse_all`.
	 */
	tree_collapsed_all: DiskfileTreeExpansion | null = $state.raw()!;

	/** The explorer tree's active row's `key` — see `DiskfileTreeState.active_key`. */
	tree_active_key: string | null = $state.raw()!;

	constructor(options: WorkspaceOptions) {
		super(WorkspaceJson, options);
		this.decoders = {
			groups: create_collection_decoder(
				() => this.#clear_groups(),
				(json) => this.groups.push(new EditorGroup({ app: this.app, json }))
			),
			// the sets are the tree's, read and written in place: refilled, never replaced
			tree_expanded: (paths) => {
				replace_set(this.tree_expanded, paths as ReadonlyArray<string>);
				return HANDLED;
			},
			tree_collapsed_roots: (paths) => {
				replace_set(this.tree_collapsed_roots, paths as ReadonlyArray<string>);
				return HANDLED;
			}
		};
		this.init();
	}

	/** Adds a group if the JSON leaves none, and scales the groups' shares to sum to 1. */
	override set_json(value: WorkspaceJsonInput | undefined): void {
		super.set_json(value);
		if (!this.groups.length) this.groups.push(new EditorGroup({ app: this.app }));
		normalize_group_sizes(this.groups);
	}

	override encode_property(value: unknown, key: string): unknown {
		if (value instanceof SvelteSet) return Array.from(value);
		return super.encode_property(value, key);
	}

	#clear_groups(): void {
		for (const group of this.groups.splice(0)) group.dispose();
	}

	/**
	 * Writes the shown tabs' views' positions to their tabs
	 * (`EditorTab.capture_view`) — before the JSON is taken with the views
	 * still mounted, as a closing project's workspace is parked.
	 */
	capture_views(): void {
		for (const group of this.groups) group.selected_tab?.capture_view();
	}

	/** Disposes the groups too, so their tabs let go of what they held. */
	override dispose(): void {
		this.#clear_groups();
		super.dispose();
	}

	/**
	 * Makes `group` the active one — where tabs open and what the tab intents
	 * address by default. The `group_focus` intent's implementation — UI
	 * calls `app.intents.group_focus`, not this.
	 *
	 * @returns whether `group` is the workspace's
	 */
	focus_group(group: EditorGroup): boolean {
		if (!this.groups.includes(group)) return false;
		this.active_group_id = group.id;
		return true;
	}

	/**
	 * Splits `group`: a new group to its right, taking half its share, opens
	 * `address` (the group's selected tab when omitted) as a permanent tab
	 * with that tab's view state — VS Code's split right, the address then
	 * shown in both — and becomes the active group. A terminal's tab moves
	 * instead, its one view. With no such tab nothing splits: a group closes
	 * with its last tab, so an empty one would have no way to close — nor
	 * for a terminal's when it's the group's only tab, which would empty it.
	 *
	 * @returns the new group, or `null` when nothing split, as for a `group` that
	 * isn't the workspace's
	 */
	split_group(group: EditorGroup, address?: TabAddress): EditorGroup | null {
		const index = this.groups.indexOf(group);
		if (index === -1) return null;
		const source = address === undefined ? group.selected_tab : group.get(address);
		if (!source) return null;
		const moves = source.address.kind === 'terminal';
		if (moves && group.items.size < 2) return null;
		source.capture_view();
		const created = new EditorGroup({ app: this.app, json: { size: group.size / 2 } });
		group.size /= 2;
		this.groups.splice(index + 1, 0, created);
		created.insert(source.address, to_editor_tab_view_json(source), null);
		if (moves) {
			group.settle_close(source);
			group.remove_moved_tab(source.id);
		}
		this.active_group_id = created.id;
		return created;
	}

	/**
	 * Removes `group` once it has no tab — a group closes with its last tab,
	 * as VS Code's do — unless it's the only one: its share goes to the
	 * neighbor on its left (else its right), which takes its reopen stack
	 * and, if it was active, becomes the active group.
	 *
	 * @returns whether the group was removed
	 */
	remove_group_if_empty(group: EditorGroup): boolean {
		if (group.items.size > 0 || this.groups.length < 2) return false;
		const index = this.groups.indexOf(group);
		if (index === -1) return false;
		const neighbor = this.groups[index === 0 ? 1 : index - 1]!;
		neighbor.size += group.size;
		neighbor.adopt_recently_closed(group);
		if (this.active_group === group) this.active_group_id = neighbor.id;
		this.groups.splice(index, 1);
		group.dispose();
		return true;
	}

	/**
	 * Sets `group`'s share of the row to `size`, clamped so it and the group
	 * on its right each keep `EDITOR_GROUP_SIZE_MIN` — the right one gives or
	 * takes the difference, so the others don't move. The `group_resize`
	 * intent's implementation — UI calls `app.intents.group_resize`, not this.
	 *
	 * @returns the share `group` has now — its old one when the two are too narrow
	 * for both minimums — or `null` for a group that isn't the workspace's or has no
	 * group on its right
	 */
	resize_group(group: EditorGroup, size: number): number | null {
		const index = this.groups.indexOf(group);
		const right = this.groups[index + 1];
		if (index === -1 || !right) return null;
		const pair = group.size + right.size;
		const clamped = Math.min(Math.max(size, EDITOR_GROUP_SIZE_MIN), pair - EDITOR_GROUP_SIZE_MIN);
		// a pair too narrow for both minimums keeps its split
		if (!(clamped >= EDITOR_GROUP_SIZE_MIN)) return group.size;
		group.size = clamped;
		right.size = pair - clamped;
		return clamped;
	}

	/**
	 * Takes `from`'s layout — the nav, the panes, the sidebar's view, the file and
	 * diff views' preferences, the explorer's mode — leaving its own root, editor
	 * groups, tree, and terminal.
	 */
	copy_layout(from: Workspace): void {
		this.show_nav = from.show_nav;
		this.panes = $state.snapshot(from.panes);
		this.sidebar_view = from.sidebar_view;
		this.show_diskfile_details = from.show_diskfile_details;
		this.diff_split = from.diff_split;
		this.explorer_mode = from.explorer_mode;
	}

	/**
	 * Toggle the nav's visibility. The `nav_toggle` intent's
	 * implementation — UI calls `app.intents.nav_toggle`, not this.
	 */
	toggle_nav(value: boolean = !this.show_nav): boolean {
		this.show_nav = value;
		return value;
	}

	/**
	 * Show or hide the sidebar, or show a view in it — VS Code's activity bar:
	 * a `view` with no `show` shows that view, or hides the sidebar when it
	 * already shows it. Hiding the sidebar ignores `view`. The `sidebar_toggle`
	 * intent's implementation — UI calls `app.intents.sidebar_toggle`, not this.
	 *
	 * @returns whether the sidebar shows, and its view
	 */
	toggle_sidebar(show?: boolean, view?: SidebarViewName): { show: boolean; view: SidebarViewName } {
		const pane = this.panes.sidebar;
		const value =
			show ?? (view === undefined ? !pane.show : !(pane.show && view === this.sidebar_view));
		pane.show = value;
		if (view !== undefined && value) this.sidebar_view = view;
		return { show: value, view: this.sidebar_view };
	}

	/**
	 * Toggle the auxbar's visibility. The `auxbar_toggle` intent's
	 * implementation — UI calls `app.intents.auxbar_toggle`, not this.
	 */
	toggle_auxbar(value: boolean = !this.panes.auxbar.show): boolean {
		this.panes.auxbar.show = value;
		return value;
	}

	/**
	 * Toggle the panel's visibility. The `panel_toggle` intent's
	 * implementation — UI calls `app.intents.panel_toggle`, not this.
	 */
	toggle_panel(value: boolean = !this.panes.panel.show): boolean {
		this.panes.panel.show = value;
		return value;
	}

	/**
	 * Set a pane's size — a side pane's width, the panel's height — clamped
	 * to its bounds. The `pane_resize` intent's implementation — UI calls
	 * `app.intents.pane_resize`, not this.
	 *
	 * @returns the size the pane took
	 */
	resize_pane(pane: PaneName, size: number): number {
		const clamped = clamp_pane_size(pane, size);
		this.panes[pane].size = clamped;
		return clamped;
	}

	/**
	 * Shows the file explorer as a list or a tree. The `explorer_mode_set`
	 * intent's implementation — UI calls `app.intents.explorer_mode_set`, not this.
	 */
	set_explorer_mode(mode: DiskfileExplorerMode): void {
		this.explorer_mode = mode;
	}

	/**
	 * Toggle the file views' details drawer. The `diskfile_details_toggle`
	 * intent's implementation — UI calls `app.intents.diskfile_details_toggle`,
	 * not this.
	 */
	toggle_diskfile_details(value: boolean = !this.show_diskfile_details): boolean {
		this.show_diskfile_details = value;
		return value;
	}

	/**
	 * Toggle whether diffs show side by side. The `diff_split_toggle`
	 * intent's implementation — UI calls `app.intents.diff_split_toggle`,
	 * not this.
	 */
	toggle_diff_split(value: boolean = !this.diff_split): boolean {
		this.diff_split = value;
		return value;
	}
}
