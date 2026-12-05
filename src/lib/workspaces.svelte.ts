import { SvelteMap } from 'svelte/reactivity';

import type { Frontend } from './frontend.svelte.ts';
import type { DiskfileDirectoryPath } from './diskfile_types.ts';
import { Workspace } from './workspace.svelte.ts';

/**
 * The window's workspaces: one per open project, by root, and one for the
 * window with no project open. `active` is the active project's, so
 * switching project (`Projects.activate`) swaps the whole workspace.
 *
 * Page memory: a project's workspace lives while it's open here.
 */
export class Workspaces {
	readonly app: Frontend;

	/** The window's workspace while no project is active. */
	readonly unscoped: Workspace;

	readonly #by_root: SvelteMap<DiskfileDirectoryPath, Workspace> = new SvelteMap();

	/** The active project's workspace, else `unscoped`. */
	readonly active: Workspace = $derived.by(() => {
		const project = this.app.projects.active;
		return (project && this.#by_root.get(project.root)) ?? this.unscoped;
	});

	constructor(app: Frontend) {
		this.app = app;
		this.unscoped = new Workspace({ app });
	}

	get(root: DiskfileDirectoryPath): Workspace | undefined {
		return this.#by_root.get(root);
	}

	/**
	 * Makes the workspace of the project at `root` if it has none — taking
	 * the shown workspace's layout (`Workspace.copy_layout`), so a newly
	 * opened project looks like the window did.
	 */
	add(root: DiskfileDirectoryPath): Workspace {
		const existing = this.#by_root.get(root);
		if (existing) return existing;
		const workspace = new Workspace({ app: this.app, json: { root } });
		workspace.copy_layout(this.active);
		this.#by_root.set(root, workspace);
		return workspace;
	}

	/**
	 * Drops the workspace of the project at `root`, closed here. When it's
	 * the shown one and the last, its layout goes to `unscoped`, so closing
	 * every project keeps the window as it was.
	 */
	remove(root: DiskfileDirectoryPath): void {
		const workspace = this.#by_root.get(root);
		if (!workspace) return;
		// before the delete, after which `active` falls back to `unscoped`
		const shown = this.active === workspace;
		this.#by_root.delete(root);
		if (shown && this.#by_root.size === 0) this.unscoped.copy_layout(workspace);
		workspace.dispose();
	}
}
