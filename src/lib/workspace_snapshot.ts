/**
 * The saved form of a workspace (`workspace_save` / `workspace_load`): the
 * `Workspace` cell's JSON as the daemon keeps it for the next page load, at
 * `WORKSPACE_SNAPSHOT_VERSION`.
 *
 * What's left out of it: chat tabs (chats live in page memory, so a reload
 * would bring each back dead) and terminals by their cell ids, which a
 * reload remakes — the panel's and each terminal tab's are kept by the
 * daemon `terminal_id` instead and bound again on resume to the terminal
 * here with that id (one restarted here is kept by its last id, even if the
 * restart failed; one that never had an id loses its tab).
 * A file tab whose file is gone by then resumes struck through, as a parked
 * one does, and a terminal tab with no such terminal resumes saying it ended.
 *
 * @module
 */

import { nullable, object, parse, type Infer } from '@fuzdev/fuz_schema/schema.ts';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { EditorGroupJson } from './editor_group.svelte.ts';
import type { EditorTabJson } from './editor_tab.svelte.ts';
import type { SavedWorkspace, WorkspaceData } from './action_specs.ts';
import { WorkspaceJson, type Workspace } from './workspace.svelte.ts';

/**
 * The version a snapshot is saved at. Bump it whenever the snapshot's shape
 * changes: `WorkspaceSnapshot`, `WorkspaceJson`, and every schema inside it (the
 * groups, the tabs, their addresses and view state). On resume an older snapshot
 * is dropped, not migrated, and a newer one is left as it is
 * (`WorkspaceResumeStatus`).
 */
export const WORKSPACE_SNAPSHOT_VERSION = 3;

/**
 * A saved workspace's data: the workspace's JSON — its panel terminal left
 * `null`, its terminal tabs by daemon `terminal_id`, no chat tabs — and the
 * panel terminal's daemon `terminal_id`.
 */
export const WorkspaceSnapshot = object({
	workspace: WorkspaceJson,
	terminal_id: nullable(Uuid)
});
export type WorkspaceSnapshot = Infer<typeof WorkspaceSnapshot>;

/**
 * `group` with its tabs replaced by `items` — a subset of its tabs, some
 * perhaps moved — keeping the order, the recent ids, the selection, and the
 * preview consistent with the tabs left: a removed selection moves to the
 * most recent remaining tab, else the first in order.
 */
export const to_group_json_with_items = (
	group: EditorGroupJson,
	items: Array<EditorTabJson>
): EditorGroupJson => {
	const ids = new Set(items.map((tab) => tab.id));
	const tab_order = group.tab_order.filter((id) => ids.has(id));
	const recent_tab_ids = group.recent_tab_ids.filter((id) => ids.has(id));
	const keeps = (id: Uuid | null): id is Uuid => id !== null && ids.has(id);
	return {
		...group,
		items,
		tab_order,
		recent_tab_ids,
		selected_tab_id: keeps(group.selected_tab_id)
			? group.selected_tab_id
			: (recent_tab_ids[0] ?? tab_order[0] ?? items[0]?.id ?? null),
		preview_tab_id: keeps(group.preview_tab_id) ? group.preview_tab_id : null
	};
};

/**
 * The snapshot `workspace_save` sends for `workspace` — reads its state, so
 * called in an effect it tracks every change to it.
 */
export const to_workspace_snapshot = (app: Frontend, workspace: Workspace): WorkspaceSnapshot => {
	const json = workspace.to_json();
	// a restarting one's last id, as for a terminal tab below
	const panel_terminal = json.active_terminal_id
		? app.terminals.items.get(json.active_terminal_id)
		: undefined;
	const terminal_id =
		(panel_terminal &&
			(panel_terminal.terminal_id ?? app.terminals.find_past_terminal_id(panel_terminal))) ||
		null;
	const groups = json.groups.map((group) => {
		if (
			!group.items.some((tab) => tab.address.kind === 'chat' || tab.address.kind === 'terminal')
		) {
			return group;
		}
		const items: Array<EditorTabJson> = [];
		for (const tab of group.items) {
			const { address } = tab;
			if (address.kind === 'chat') continue;
			if (address.kind === 'terminal') {
				const terminal = app.terminals.items.get(address.id);
				// no terminal here: the tab names one gone already, kept to say so
				if (!terminal) {
					items.push(tab);
					continue;
				}
				// a restart's new process has no id yet: its last one, so the tab isn't left out
				const terminal_id = terminal.terminal_id ?? app.terminals.find_past_terminal_id(terminal);
				if (terminal_id) items.push({ ...tab, address: { kind: 'terminal', id: terminal_id } });
				continue;
			}
			items.push(tab);
		}
		return to_group_json_with_items(group, items);
	});
	// a group left with no tab — only chat tabs, or none — resumes as none, as it would close
	// with its last tab, its reopen stack with it (no group's is saved); the others' shares
	// scale to fill the row on resume (`normalize_group_sizes`)
	const kept = groups.filter((group) => group.items.length > 0);
	const resumed = kept.length ? kept : groups.slice(0, 1);
	const active_group_id = resumed.some((group) => group.id === json.active_group_id)
		? json.active_group_id
		: null;
	return {
		workspace: { ...json, active_terminal_id: null, active_group_id, groups: resumed },
		terminal_id
	};
};

/**
 * The workspace JSON a saved workspace resumes as, or `null` when it was saved
 * at another `WORKSPACE_SNAPSHOT_VERSION` or doesn't parse at this one.
 *
 * Its panel terminal and terminal tabs are bound to the terminals here with the
 * saved `terminal_id`s. With no match, the panel's is `null` and a tab keeps the
 * saved id, so it shows as ended.
 */
export const from_saved_workspace = (
	app: Frontend,
	saved: SavedWorkspace
): WorkspaceJson | null => {
	if (saved.version !== WORKSPACE_SNAPSHOT_VERSION) return null;
	const parsed = parse(WorkspaceSnapshot, saved.data);
	if (!parsed.ok) return null;
	const { workspace, terminal_id } = parsed.value;
	const { terminals } = app;
	return {
		...workspace,
		active_terminal_id: (terminal_id && terminals.get_by_terminal_id(terminal_id)?.id) ?? null,
		// a terminal tab's daemon id to the cell that has it, else kept: the tab says it ended
		groups: workspace.groups.map((group) =>
			group.items.some((tab) => tab.address.kind === 'terminal')
				? {
						...group,
						items: group.items.map((tab) => {
							const { address } = tab;
							if (address.kind !== 'terminal') return tab;
							const terminal = terminals.get_by_terminal_id(address.id);
							return terminal ? { ...tab, address: { kind: 'terminal', id: terminal.id } } : tab;
						})
					}
				: group
		)
	};
};

/**
 * `json` without the terminal tabs whose terminal another open workspace's
 * tab holds (`Workspaces.holding`) — a terminal has one view, and the workspace open already keeps
 * it, as a live workspace wins over a saved one. What a workspace restored
 * from its parked or saved JSON (`Workspaces`) starts from.
 *
 * @param workspace - the workspace `json` is for, if it's open — its own
 *   tabs, which `json` replaces, don't count
 */
export const to_workspace_json_without_shown_terminals = (
	app: Frontend,
	json: WorkspaceJson,
	workspace: Workspace | null
): WorkspaceJson => {
	const shown: Set<Uuid> = new Set();
	for (const other of app.workspaces.holding) {
		if (other === workspace) continue;
		for (const group of other.groups) {
			for (const tab of group.items.values) {
				if (tab.address.kind === 'terminal') shown.add(tab.address.id);
			}
		}
	}
	const drops = (tab: EditorTabJson): boolean =>
		tab.address.kind === 'terminal' && shown.has(tab.address.id);
	if (!json.groups.some((group) => group.items.some(drops))) return json;
	const groups = json.groups.map((group) =>
		group.items.some(drops)
			? to_group_json_with_items(
					group,
					group.items.filter((tab) => !drops(tab))
				)
			: group
	);
	// a group left with no tab goes, as it would close with its last (`to_workspace_snapshot`)
	const kept = groups.filter((group) => group.items.length > 0);
	return { ...json, groups: kept.length ? kept : groups.slice(0, 1) };
};

/**
 * `snapshot` as JSON text without its tabs' caret and scroll, to tell whether a
 * workspace changed: a view writes those as it hides, without anyone changing
 * the workspace.
 */
export const to_workspace_fingerprint = (snapshot: WorkspaceSnapshot): string =>
	JSON.stringify({
		...snapshot,
		workspace: {
			...snapshot.workspace,
			groups: snapshot.workspace.groups.map((group) => ({
				...group,
				items: group.items.map((tab) => ({ ...tab, text_position: null, preview_position: null }))
			}))
		}
	});

/** `text`'s size in bytes of UTF-8 — what the daemon measures against `WORKSPACE_DATA_MAX_BYTES`. */
export const to_workspace_byte_length = (text: string): number =>
	new TextEncoder().encode(text).byteLength;

/** `snapshot` as `workspace_save`'s `data`, with its compact JSON text. */
export const to_workspace_data = (
	snapshot: WorkspaceSnapshot
): { data: WorkspaceData; text: string } => ({ data: snapshot, text: JSON.stringify(snapshot) });
