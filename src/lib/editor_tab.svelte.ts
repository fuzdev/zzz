import {
	integer,
	nullable,
	number,
	object,
	one_of,
	with_default,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import type { Diskfile } from './diskfile.svelte.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import type { EditorGroup } from './editor_group.svelte.ts';
import type { HistoryEntry } from './diskfile_history.svelte.ts';
import { EditorTabAddress } from './action_specs.ts';
import { to_tab_address_path, to_tab_key } from './tab_address.ts';
import { MarkdownViewMode, to_default_markdown_view_mode } from './markdown_view_mode.ts';
import { DiskfileCompareBase } from './diskfile_compare.ts';

/** Where a scrolled box was, in CSS pixels — see `EditorTab.preview_position`. */
export const TabScrollPosition = object({ scroll_top: number, scroll_left: number });
export type TabScrollPosition = Infer<typeof TabScrollPosition>;

/**
 * Where a text field's caret, selection, and scroll were — see
 * `EditorTab.text_position`. The offsets index the field's value, as
 * `HTMLTextAreaElement.selectionStart` does.
 */
export const TabTextPosition = object({
	selection_start: integer,
	selection_end: integer,
	selection_direction: one_of(['forward', 'backward', 'none']),
	scroll_top: number,
	scroll_left: number
});
export type TabTextPosition = Infer<typeof TabTextPosition>;

// TODO a chat, terminal, or view tab has view state of its own: when one renders, the file
// tab's fields below move into a per-kind shape (`EDITOR_TAB_KINDS`)
export const EditorTabJson = cell_json_schema(
	{
		address: EditorTabAddress,
		/** The markdown view's mode chosen in the tab, `null` until one is — see `markdown_view_mode`. */
		markdown_mode: with_default(nullable(MarkdownViewMode), null),
		/** What the file's diff is from while the tab compares it, `null` when it doesn't — see `comparing`. */
		compare_base: with_default(nullable(DiskfileCompareBase), null),
		/** The text editor's caret, selection, and scroll when the tab last hid — the source pane's in the markdown view. */
		text_position: with_default(nullable(TabTextPosition), null),
		/** The markdown preview's scroll when the tab last hid. */
		preview_position: with_default(nullable(TabScrollPosition), null)
	},
	'EditorTab'
);
export type EditorTabJson = Infer<typeof EditorTabJson>;
export type EditorTabJsonInput = InferInput<typeof EditorTabJson>;

/** A tab's view state — its JSON but for the cell's identity and its address. */
export type EditorTabViewJson = Pick<
	EditorTabJson,
	'markdown_mode' | 'compare_base' | 'text_position' | 'preview_position'
>;

/** `tab`'s view state, for a new tab at its address (a closed tab reopened). */
export const to_editor_tab_view_json = (tab: EditorTab): EditorTabViewJson => ({
	markdown_mode: tab.markdown_mode,
	compare_base: tab.compare_base,
	text_position: tab.text_position,
	preview_position: tab.preview_position
});

export interface EditorTabOptions extends CellOptions<typeof EditorTabJson> {
	group: EditorGroup;
}

/**
 * A tab of an editor group (`EditorGroup`), showing what its `address` names,
 * with its own view state: the markdown mode, the compare, and where the
 * caret and scroll were (VS Code's per-editor view state). A view writes the
 * positions as it hides — see `capture_view` — and restores them as it shows
 * (`editor_tab_view_position.svelte.ts`).
 */
export class EditorTab extends Cell<typeof EditorTabJson> {
	/** What the tab shows — a file tab follows its path, not a particular `Diskfile` cell. */
	address: EditorTabAddress = $state.raw()!;
	markdown_mode: MarkdownViewMode | null = $state.raw()!;
	compare_base: DiskfileCompareBase | null = $state.raw()!;
	text_position: TabTextPosition | null = $state.raw()!;
	preview_position: TabScrollPosition | null = $state.raw()!;

	/**
	 * The group the tab is in — its preview and selected state are the
	 * group's, so they're derived here rather than kept on each tab.
	 */
	readonly group: EditorGroup;

	/** `address` as a string, unique in the group — see `to_tab_key`. */
	readonly key: string = $derived(to_tab_key(this.address));

	/** The file the tab shows, `null` for a tab that isn't a file's. */
	readonly path: DiskfilePath | null = $derived(to_tab_address_path(this.address));

	/** Derived from the group's state. */
	readonly is_preview: boolean = $derived.by(() => this.group.preview_tab_id === this.id);

	/** Derived from the group's state. */
	readonly is_selected: boolean = $derived.by(() => this.group.selected_tab_id === this.id);

	/** The cell of the file the tab shows, if it's a file's tab and there is one. */
	readonly diskfile: Diskfile | undefined = $derived(
		this.path === null ? undefined : this.app.diskfiles.peek(this.path)
	);

	/**
	 * The mode the markdown view shows the tab's file in: the one chosen in the
	 * tab, else `split`, or `preview` when the content can't be loaded (read-only).
	 */
	readonly markdown_view_mode: MarkdownViewMode = $derived(
		this.markdown_mode ??
			to_default_markdown_view_mode(this.diskfile?.content_status !== 'unloadable')
	);

	/**
	 * Whether the views show the diff (`DiskfileCompareView`) in place of the
	 * editor: the tab compares (`compare_base`) and the file's content is loaded.
	 */
	readonly comparing: boolean = $derived(
		this.compare_base !== null && (this.diskfile?.content ?? null) !== null
	);

	/**
	 * The history entry the diff is from, when `compare_base` names one still
	 * in the file's `DiskfileEditorState.content_history` — `null` for the disk
	 * version, which an entry gone from the history falls back to.
	 */
	readonly compare_base_entry: HistoryEntry | null = $derived.by(() => {
		const base = this.compare_base;
		if (base === null || base === 'disk' || this.path === null) return null;
		const editor_state = this.app.diskfiles.find_editor_state(this.path);
		return editor_state?.content_history.find((entry) => entry.id === base) ?? null;
	});

	/**
	 * The text the diff is from: the entry's (`compare_base_entry`), else the
	 * disk content — `null` while the content isn't loaded. The diff is to the
	 * file's `DiskfileEditorState.current_content`, whatever the views show.
	 */
	readonly compare_base_content: string | null = $derived(
		this.compare_base_entry?.content ?? this.diskfile?.content ?? null
	);

	/**
	 * Bumped by `reset_view` — a view mounted before it writes nothing back
	 * as it hides, so a preview tab reused for another file never takes the
	 * last file's caret.
	 */
	#view_generation = 0;

	/** The shown views' writers of their positions — see `capture_view`. */
	readonly #view_capturers: Set<() => void> = new Set();

	constructor(options: EditorTabOptions) {
		super(EditorTabJson, options);
		this.group = options.group;
		this.init();
	}

	/** The count `reset_view` bumps — see `#view_generation`. */
	get view_generation(): number {
		return this.#view_generation;
	}

	/**
	 * Forgets the tab's view state — for a tab reused to show something else
	 * (the preview tab), never for one that follows its file to a new path.
	 *
	 * @mutates this - every view state field, and `view_generation`
	 */
	reset_view(): void {
		this.#view_generation++;
		this.markdown_mode = null;
		this.compare_base = null;
		this.text_position = null;
		this.preview_position = null;
	}

	/**
	 * Registers a shown view's writer of its positions, called by
	 * `capture_view`.
	 *
	 * @returns unregisters it
	 */
	add_view_capturer(capture: () => void): () => void {
		this.#view_capturers.add(capture);
		return () => {
			this.#view_capturers.delete(capture);
		};
	}

	/**
	 * Writes the shown views' positions to the tab now — before its JSON is
	 * taken while they're still mounted (a project's workspace parked as it
	 * closes), since a view writes them only as it hides.
	 */
	capture_view(): void {
		for (const capture of this.#view_capturers) capture();
	}
}
