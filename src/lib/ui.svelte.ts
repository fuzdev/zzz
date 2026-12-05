import {
	boolean,
	number,
	with_default,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import type { PaneName } from './action_specs.ts';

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

export const UiJson = cell_json_schema(
	{
		show_main_dialog: with_default(boolean, false),
		show_palette: with_default(boolean, false),
		show_nav: with_default(boolean, true),
		nav_width: with_default(number, PANE_SIZES.nav.initial),
		tutorial_for_database: with_default(boolean, true),
		tutorial_for_chats: with_default(boolean, true),
		tutorial_for_prompts: with_default(boolean, true),
		tutorial_for_diskfiles: with_default(boolean, true),
		show_auxbar: with_default(boolean, false),
		auxbar_width: with_default(number, PANE_SIZES.auxbar.initial),
		show_panel: with_default(boolean, false),
		panel_height: with_default(number, PANE_SIZES.panel.initial),
		/** Every file view's details drawer, a layout preference shared by every file. */
		show_diskfile_details: with_default(boolean, true),
		/** Whether diffs show the two versions side by side, a preference shared by every diff. */
		diff_split: with_default(boolean, false)
	},
	'Ui'
);
export type UiJson = Infer<typeof UiJson>;
export type UiJsonInput = InferInput<typeof UiJson>;

export interface UiOptions extends CellOptions<typeof UiJson> {}
export class Ui extends Cell<typeof UiJson> {
	show_main_dialog: boolean = $state.raw()!;
	show_palette: boolean = $state.raw()!;
	show_nav: boolean = $state.raw()!;
	nav_width: number = $state.raw()!;
	tutorial_for_database: boolean = $state.raw()!;
	tutorial_for_chats: boolean = $state.raw()!;
	tutorial_for_prompts: boolean = $state.raw()!;
	tutorial_for_diskfiles: boolean = $state.raw()!;
	show_auxbar: boolean = $state.raw()!;
	auxbar_width: number = $state.raw()!;
	show_panel: boolean = $state.raw()!;
	panel_height: number = $state.raw()!;
	show_diskfile_details: boolean = $state.raw()!;
	diff_split: boolean = $state.raw()!;

	// TODO revisit this API, maybe with an associated attachment?
	/** Consumed by components like `ContentEditor` for focusing elements. */
	pending_element_to_focus_key: string | number | null = $state.raw(null);

	constructor(options: UiOptions) {
		super(UiJson, options);
		this.init();
	}

	// TODO think about the main menu allowing any components to add snippets
	/**
	 * Toggle the main menu visibility. The `main_menu_toggle` intent's
	 * implementation — UI calls `app.intents.main_menu_toggle`, not this.
	 */
	toggle_main_menu(value: boolean = !this.show_main_dialog): boolean {
		this.show_main_dialog = value;
		return value;
	}

	/**
	 * Toggle the command palette's visibility. The `palette_toggle` intent's
	 * implementation — UI calls `app.intents.palette_toggle`, not this.
	 */
	toggle_palette(value: boolean = !this.show_palette): boolean {
		this.show_palette = value;
		return value;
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
