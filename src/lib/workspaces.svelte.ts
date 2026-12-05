import { SvelteMap } from 'svelte/reactivity';
import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { DiskfileDirectoryPath, DiskfilePath } from './diskfile_types.ts';
import type { EditorTabJson } from './editor_tab.svelte.ts';
import { Workspace, type WorkspaceJson } from './workspace.svelte.ts';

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

	/**
	 * Closed projects' workspaces, by root, as JSON — their tabs holding
	 * nothing — restored when the project opens again (`add`).
	 */
	readonly #parked: Map<DiskfileDirectoryPath, WorkspaceJson> = new Map();

	/** Every open workspace, `unscoped` first. */
	readonly all: ReadonlyArray<Workspace> = $derived.by(() => [
		this.unscoped,
		...this.#by_root.values()
	]);

	/** The active project's workspace, else `unscoped`. */
	readonly active: Workspace = $derived.by(() => {
		const project = this.app.projects.active;
		return (project && this.#by_root.get(project.root)) ?? this.unscoped;
	});

	constructor(app: Frontend) {
		this.app = app;
		this.unscoped = new Workspace({ app });
	}

	/**
	 * Follows a renamed file in the parked workspaces' tabs, so a reopen
	 * shows it at its new path — `DiskfilesEditor.move_path` covers the open ones.
	 */
	move_parked_path(from: DiskfilePath, to: DiskfilePath): void {
		const is_at = (tab: EditorTabJson, path: DiskfilePath): boolean =>
			tab.address.kind === 'file' && tab.address.path === path;
		this.#map_parked_items((items) => {
			if (!items.some((tab) => is_at(tab, from))) return null;
			// never two tabs on one address — as `EditorGroup.move_path`, the tab already there stays
			const taken = items.some((tab) => is_at(tab, to));
			return items.flatMap((tab) =>
				is_at(tab, from)
					? taken
						? []
						: [{ ...tab, address: { ...tab.address, path: to } }]
					: [tab]
			);
		});
	}

	/**
	 * Rewrites each parked group's tabs with `map` — `null` for a group it
	 * leaves alone — keeping the order, recent ids, selection, and preview
	 * consistent with the tabs left.
	 */
	#map_parked_items(map: (items: Array<EditorTabJson>) => Array<EditorTabJson> | null): void {
		for (const [root, json] of this.#parked) {
			let changed = false;
			const groups = json.groups.map((group) => {
				const items = map(group.items);
				if (!items) return group;
				changed = true;
				const ids = new Set(items.map((tab) => tab.id));
				const tab_order = group.tab_order.filter((id) => ids.has(id));
				const recent_tab_ids = group.recent_tab_ids.filter((id) => ids.has(id));
				const keeps = (id: Uuid | null): id is Uuid => id !== null && ids.has(id);
				return {
					...group,
					items,
					tab_order,
					recent_tab_ids,
					// as a close moves the selection: the most recent tab left, else the first in order
					selected_tab_id: keeps(group.selected_tab_id)
						? group.selected_tab_id
						: (recent_tab_ids[0] ?? tab_order[0] ?? items[0]?.id ?? null),
					preview_tab_id: keeps(group.preview_tab_id) ? group.preview_tab_id : null
				};
			});
			if (changed) this.#parked.set(root, { ...json, groups });
		}
	}

	get(root: DiskfileDirectoryPath): Workspace | undefined {
		return this.#by_root.get(root);
	}

	/**
	 * Makes the workspace of the project at `root` if it has none: the one
	 * parked when it closed (`remove`), its tabs holding their files again,
	 * else a new one taking the shown workspace's layout
	 * (`Workspace.copy_layout`), so a newly opened project looks like the
	 * window did.
	 */
	add(root: DiskfileDirectoryPath): Workspace {
		const existing = this.#by_root.get(root);
		if (existing) return existing;
		const parked = this.#parked.get(root);
		this.#parked.delete(root);
		const workspace = new Workspace({ app: this.app, json: parked ?? { root } });
		if (!parked) workspace.copy_layout(this.active);
		this.#by_root.set(root, workspace);
		return workspace;
	}

	/**
	 * Parks the workspace of the project at `root`, closed here: kept as
	 * JSON for `add` to restore, its cells disposed, so its tabs let go of
	 * their files (a draft stays, dormant). When it's the shown one and the
	 * last, its layout goes to `unscoped`, so closing every project keeps the
	 * window as it was.
	 */
	remove(root: DiskfileDirectoryPath): void {
		const workspace = this.#by_root.get(root);
		if (!workspace) return;
		// before the delete, after which `active` falls back to `unscoped`
		const shown = this.active === workspace;
		this.#by_root.delete(root);
		if (shown && this.#by_root.size === 0) this.unscoped.copy_layout(workspace);
		// the shown tab's caret and scroll, which its view writes only as it hides — after this
		workspace.capture_views();
		this.#parked.set(root, workspace.to_json());
		workspace.dispose();
	}
}
