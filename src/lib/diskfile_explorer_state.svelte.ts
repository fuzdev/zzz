// @slop Claude Sonnet 3.7

import { boolean, with_default, type Infer, type InferInput } from '@fuzdev/fuz_schema/schema.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { DiskfileTreeState } from './diskfile_tree_state.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import type { DiskfilePath } from './diskfile_types.ts';

export const DiskfileExplorerStateJson = cell_json_schema(
	{
		show_sort_controls: with_default(boolean, false)
	},
	'DiskfileExplorerState'
);
export type DiskfileExplorerStateJson = Infer<typeof DiskfileExplorerStateJson>;
export type DiskfileExplorerStateJsonInput = InferInput<typeof DiskfileExplorerStateJson>;

export type DiskfileExplorerStateOptions = CellOptions<typeof DiskfileExplorerStateJson>;

/**
 * The file explorer's state (`Diskfiles.explorer`) — its tree and the list's
 * sort controls. The tabs it opens are the editor area's (`EditorArea`).
 */
export class DiskfileExplorerState extends Cell<typeof DiskfileExplorerStateJson> {
	/** Controls visibility of sort controls in the file explorer's list mode. */
	show_sort_controls: boolean = $state.raw(false);

	/**
	 * The explorer's tree mode — its expanded folders and active row are the
	 * workspace's (`Workspace.tree_expanded`), so they survive a switch to the
	 * list and back, and each project keeps its own.
	 */
	readonly tree: DiskfileTreeState = new DiskfileTreeState({ app: this.app });

	constructor(options: DiskfileExplorerStateOptions) {
		super(DiskfileExplorerStateJson, options);
		this.init();
	}

	/**
	 * Follows a renamed file in the tree's active row
	 * (`DiskfileTreeState.move_path`). Called by `Diskfiles.rename`, beside
	 * `EditorArea.move_path` for the tabs.
	 *
	 * @mutates this - the tree
	 */
	move_path(from: DiskfilePath, to: DiskfilePath): void {
		this.tree.move_path(from, to);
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
	 * row or a tab; the `file_reveal` intent also shows the explorer in the
	 * sidebar.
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
