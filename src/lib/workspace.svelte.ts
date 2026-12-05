import {
	array,
	boolean,
	nullable,
	number,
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
import type { PaneName } from './action_specs.ts';
import { EditorGroup, EditorGroupJson } from './editor_group.svelte.ts';
import { create_collection_decoder } from './cell_helpers.ts';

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
	nav: { initial: 180, min: 120, max: 480 },
	auxbar: { initial: 260, min: 200, max: 640 },
	panel: { initial: 280, min: 100, max: 1200 }
};

/** Clamp `size` to `pane`'s bounds, rounded to a whole pixel; a non-finite size is the pane's initial size. */
export const clamp_pane_size = (pane: PaneName, size: number): number => {
	const { initial, min, max } = PANE_SIZES[pane];
	if (!Number.isFinite(size)) return initial;
	return Math.min(max, Math.max(min, Math.round(size)));
};

export const WorkspaceJson = cell_json_schema(
	{
		/** The project's root, `null` for the window with no project open. */
		root: with_default(nullable(DiskfileDirectoryPath), null),
		show_nav: with_default(boolean, true),
		nav_width: with_default(number, PANE_SIZES.nav.initial),
		show_auxbar: with_default(boolean, false),
		auxbar_width: with_default(number, PANE_SIZES.auxbar.initial),
		show_panel: with_default(boolean, false),
		panel_height: with_default(number, PANE_SIZES.panel.initial),
		/** Every file view's details drawer, shared by every file. */
		show_diskfile_details: with_default(boolean, true),
		/** Whether diffs show the two versions side by side, shared by every diff. */
		diff_split: with_default(boolean, false),
		/** Whether the file explorer shows a list or a tree. */
		explorer_mode: with_default(DiskfileExplorerMode, 'tree'),
		/** The panel's shown terminal, by its cell's id — see `Terminals.active`. */
		active_terminal_id: with_default(nullable(Uuid), null),
		/** The editor area's groups, left to right — one until splits. */
		groups: with_default_fn(array(EditorGroupJson), () => []),
		/** The group tabs open in and the tab intents address by default, by id — see `active_group`. */
		active_group_id: with_default(nullable(Uuid), null)
	},
	'Workspace'
);
export type WorkspaceJson = Infer<typeof WorkspaceJson>;
export type WorkspaceJsonInput = InferInput<typeof WorkspaceJson>;

export interface WorkspaceOptions extends CellOptions<typeof WorkspaceJson> {}

/**
 * One project's window state — its layout, its editor groups and their
 * tabs, its explorer's, and its panel's shown terminal — so switching
 * project swaps all of it (`Workspaces`). Page memory for now; a closed
 * project's is parked as JSON for its reopen.
 */
export class Workspace extends Cell<typeof WorkspaceJson> {
	root: DiskfileDirectoryPath | null = $state.raw()!;
	show_nav: boolean = $state.raw()!;
	nav_width: number = $state.raw()!;
	show_auxbar: boolean = $state.raw()!;
	auxbar_width: number = $state.raw()!;
	show_panel: boolean = $state.raw()!;
	panel_height: number = $state.raw()!;
	show_diskfile_details: boolean = $state.raw()!;
	diff_split: boolean = $state.raw()!;
	explorer_mode: DiskfileExplorerMode = $state.raw()!;
	active_terminal_id: Uuid | null = $state.raw()!;
	active_group_id: Uuid | null = $state.raw()!;

	/** The editor area's groups — never empty (the constructor makes the first). */
	groups: Array<EditorGroup> = $state([]);

	/** The group `active_group_id` names, else the first. */
	readonly active_group: EditorGroup = $derived(
		this.groups.find((group) => group.id === this.active_group_id) ?? this.groups[0]!
	);

	// TODO the explorer tree's state isn't in the schema yet — serialize it with the persistence slice
	/**
	 * The explorer tree's expanded folders, by path with a trailing `/` —
	 * see `DiskfileTreeState.expanded`.
	 */
	readonly tree_expanded: SvelteSet<string> = new SvelteSet();

	/** The explorer tree's collapsed roots — see `DiskfileTreeState.collapsed_roots`. */
	readonly tree_collapsed_roots: SvelteSet<string> = new SvelteSet();

	/** The explorer tree's active row's `key` — see `DiskfileTreeState.active_key`. */
	tree_active_key: string | null = $state.raw(null);

	constructor(options: WorkspaceOptions) {
		super(WorkspaceJson, options);
		this.decoders = {
			groups: create_collection_decoder(
				() => this.#clear_groups(),
				(json) => this.groups.push(new EditorGroup({ app: this.app, json }))
			)
		};
		this.init();
		if (!this.groups.length) this.groups.push(new EditorGroup({ app: this.app }));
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
	 * Takes `from`'s layout — the panes, the file views' preferences, the
	 * explorer's mode — leaving its own root, tree, and terminal.
	 *
	 * @mutates this - the layout fields
	 */
	copy_layout(from: Workspace): void {
		this.show_nav = from.show_nav;
		this.nav_width = from.nav_width;
		this.show_auxbar = from.show_auxbar;
		this.auxbar_width = from.auxbar_width;
		this.show_panel = from.show_panel;
		this.panel_height = from.panel_height;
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
	 * Toggle the auxbar's visibility. The `auxbar_toggle` intent's
	 * implementation — UI calls `app.intents.auxbar_toggle`, not this.
	 */
	toggle_auxbar(value: boolean = !this.show_auxbar): boolean {
		this.show_auxbar = value;
		return value;
	}

	/**
	 * Toggle the panel's visibility. The `panel_toggle` intent's
	 * implementation — UI calls `app.intents.panel_toggle`, not this.
	 */
	toggle_panel(value: boolean = !this.show_panel): boolean {
		this.show_panel = value;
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
		switch (pane) {
			case 'nav':
				this.nav_width = clamped;
				break;
			case 'auxbar':
				this.auxbar_width = clamped;
				break;
			case 'panel':
				this.panel_height = clamped;
				break;
		}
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
