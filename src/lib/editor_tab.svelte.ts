import type { Infer, InferInput } from '@fuzdev/fuz_schema/schema.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import type { Diskfile } from './diskfile.svelte.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import type { EditorGroup } from './editor_group.svelte.ts';
import { EditorTabAddress } from './action_specs.ts';
import { to_tab_address_path, to_tab_key } from './tab_address.ts';

export const EditorTabJson = cell_json_schema(
	{
		address: EditorTabAddress
	},
	'EditorTab'
);
export type EditorTabJson = Infer<typeof EditorTabJson>;
export type EditorTabJsonInput = InferInput<typeof EditorTabJson>;

export interface EditorTabOptions extends CellOptions<typeof EditorTabJson> {
	group: EditorGroup;
}

/** A tab of an editor group (`EditorGroup`), showing what its `address` names. */
export class EditorTab extends Cell<typeof EditorTabJson> {
	/** What the tab shows — a file tab follows its path, not a particular `Diskfile` cell. */
	address: EditorTabAddress = $state.raw()!;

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

	constructor(options: EditorTabOptions) {
		super(EditorTabJson, options);
		this.group = options.group;
		this.init();
	}
}
