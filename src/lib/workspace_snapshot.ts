/**
 * The saved form of a workspace (`workspace_save` / `workspace_load`): the
 * `Workspace` cell's JSON as the daemon keeps it for the next page load, at
 * `WORKSPACE_SNAPSHOT_VERSION`.
 *
 * What's left out of it: chat tabs (chats live in page memory, so a reload
 * would bring each back dead) and the panel's terminal by its cell id, which
 * a reload remakes — it's kept by its daemon `terminal_id` instead and bound
 * again on resume if that terminal still runs. A file tab whose file is gone
 * by then resumes struck through, as a parked one does.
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
 * The saved snapshot's version. A snapshot saved at another is dropped on
 * resume, not migrated — so bump it whenever the snapshot's shape changes:
 * `WorkspaceSnapshot`, `WorkspaceJson`, and every schema inside it (the
 * groups, the tabs, their addresses and view state).
 */
export const WORKSPACE_SNAPSHOT_VERSION = 2;

/**
 * A saved workspace's data: the workspace's JSON — its panel terminal left
 * `null`, no chat tabs — and the panel terminal's daemon `terminal_id`.
 */
export const WorkspaceSnapshot = object({
	workspace: WorkspaceJson,
	terminal_id: nullable(Uuid)
});
export type WorkspaceSnapshot = Infer<typeof WorkspaceSnapshot>;

/**
 * `group` with its tabs replaced by `items` — a subset of its tabs, some
 * perhaps moved — keeping the order, the recent ids, the selection, and the
 * preview consistent with the tabs left: a selection that left moves as a
 * close moves it, to the most recent tab left, else the first in order.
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
	const terminal_id =
		(json.active_terminal_id && app.terminals.items.get(json.active_terminal_id)?.terminal_id) ||
		null;
	const groups = json.groups.map((group) =>
		group.items.some((tab) => tab.address.kind === 'chat')
			? to_group_json_with_items(
					group,
					group.items.filter((tab) => tab.address.kind !== 'chat')
				)
			: group
	);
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
 * The workspace JSON a saved workspace resumes as — its panel terminal bound
 * to the terminal here running the one it saved, else none — or `null` when
 * it was saved at another `WORKSPACE_SNAPSHOT_VERSION` or doesn't parse at
 * this one, so it's dropped.
 */
export const from_saved_workspace = (
	app: Frontend,
	saved: SavedWorkspace
): WorkspaceJson | null => {
	if (saved.version !== WORKSPACE_SNAPSHOT_VERSION) return null;
	const parsed = parse(WorkspaceSnapshot, saved.data);
	if (!parsed.ok) return null;
	const { workspace, terminal_id } = parsed.value;
	return {
		...workspace,
		active_terminal_id: (terminal_id && app.terminals.get_by_terminal_id(terminal_id)?.id) ?? null
	};
};

/**
 * `snapshot`'s text without its tabs' caret and scroll — what a workspace
 * changed by: a capture as a view hides (a page hiding, a tab switch)
 * writes those without anyone changing the workspace.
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
