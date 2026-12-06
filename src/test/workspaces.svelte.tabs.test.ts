// @vitest-environment jsdom

import { test, beforeEach, afterEach, assert } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { write_diskfile } from './diskfile_tree_test_helpers.ts';
import { seed_diskfile } from './diskfile_test_helpers.ts';

/** Each project's workspace has its own editor groups and tabs, swapped with it and parked on close. */

const dir = (path: string): DiskfileDirectoryPath => parse_or_throw(DiskfileDirectoryPath, path);
const at = (path: string): DiskfilePath => parse_or_throw(DiskfilePath, path);

const A = dir('/a/');
const B = dir('/b/');
const A_X = at('/a/x.txt');
const A_Y = at('/a/y.txt');
const B_Z = at('/b/z.txt');

const plain_info = (root: DiskfileDirectoryPath): ProjectInfoJson => ({
	root,
	name: root,
	opened_at: '2026-12-05T00:00:00.000Z',
	kind: 'plain_dir',
	registry_path: null,
	fallback: null,
	entries: [],
	focused: [root],
	ignored: {},
	rev: 1
});

let app: Frontend;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.zzz_dir = '/z/';
	app.projects.add(plain_info(A));
	app.projects.add(plain_info(B));
	write_diskfile(app, A_X, A);
	write_diskfile(app, A_Y, A);
	write_diskfile(app, B_Z, B);
});
afterEach(() => {
	app.dispose();
});

const tab_paths = (): Array<string | null> =>
	app.diskfiles.editor.active_group.ordered_tabs.map((tab) => tab.path);

test("a tab opens in the shown project's workspace, and a switch swaps the strip", () => {
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	const a_group = app.workspaces.get(A)!.active_group;
	assert.strictEqual(app.diskfiles.editor.active_group, a_group);
	assert.deepEqual(tab_paths(), [A_X]);

	app.intents.project_activate({ root: B });
	assert.strictEqual(app.diskfiles.editor.active_group, app.workspaces.get(B)!.active_group);
	assert.deepEqual(tab_paths(), []);
	assert.isNull(app.diskfiles.selected_path);
	app.intents.tab_open({ tab: { kind: 'file', path: B_Z }, permanent: true });
	assert.deepEqual(tab_paths(), [B_Z]);

	app.intents.project_activate({ root: A });
	assert.deepEqual(tab_paths(), [A_X]);
	assert.strictEqual(app.diskfiles.selected_path, A_X);
});

test("a hidden project's tab still holds its file, and is addressed by its group", async () => {
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	const a_group = app.workspaces.get(A)!.active_group;
	app.intents.project_activate({ root: B });

	assert.isTrue(app.diskfiles.editor.has_file_tab(A_X));
	assert.isTrue(app.diskfiles.is_acquired(A_X), 'its tab holds it');

	// the tab intents reach a hidden group by its id
	assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: A_X }, group: a_group.id }), {
		result: 'closed'
	});
	assert.deepEqual(a_group.ordered_tabs, []);
	assert.isFalse(app.diskfiles.editor.has_file_tab(A_X));
	await Promise.resolve();
	assert.isFalse(app.diskfiles.is_acquired(A_X));
});

test("a rename follows a hidden project's tab", () => {
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	const a_group = app.workspaces.get(A)!.active_group;
	app.intents.project_activate({ root: B });

	app.diskfiles.editor.move_path(A_X, A_Y);

	assert.deepEqual(
		a_group.ordered_tabs.map((tab) => tab.path),
		[A_Y]
	);
});

test("a pending close is its group's: a switch hides the question, and back shows it", () => {
	const x = seed_diskfile(app, A_X);
	assert.ok(x);
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	app.diskfiles.get_editor_state(x).current_content = 'draft';
	assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: A_X } }), {
		result: 'asking'
	});
	const { editor } = app.diskfiles;
	assert.strictEqual(editor.pending_close_tab?.path, A_X);

	app.intents.project_activate({ root: B });
	assert.isNull(editor.pending_close_request, 'the shown group asks nothing');

	app.intents.project_activate({ root: A });
	assert.strictEqual(editor.pending_close_tab?.path, A_X);
});

test('a preview reused for another file while its close is pending lapses the question', () => {
	const x = seed_diskfile(app, A_X);
	assert.ok(x);
	app.intents.tab_open({ tab: { kind: 'file', path: A_X } });
	app.diskfiles.get_editor_state(x).current_content = 'draft';
	const { editor } = app.diskfiles;
	// a draft promotes the preview, so make the tab a preview again to reuse it
	editor.active_group.preview_tab_id = editor.active_group.by_path.get(A_X)!.id;
	app.intents.tab_close({ tab: { kind: 'file', path: A_X } });
	assert.ok(editor.pending_close_request);

	app.intents.tab_open({ tab: { kind: 'file', path: A_Y } });

	assert.deepEqual(tab_paths(), [A_Y], 'the preview tab now shows the other file');
	assert.isNull(editor.pending_close_request);
});

test('closing a project parks its workspace, tabs and layout, and reopening restores them', async () => {
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	app.intents.tab_open({ tab: { kind: 'file', path: A_Y }, permanent: true });
	app.intents.tab_select({ tab: { kind: 'file', path: A_X } });
	app.intents.panel_toggle({ show: true });
	const a_group_id = app.workspaces.get(A)!.active_group.id;

	app.projects.remove_by_root(A);
	assert.isUndefined(app.workspaces.get(A));
	assert.isFalse(app.diskfiles.editor.has_file_tab(A_X));
	await Promise.resolve();
	assert.isFalse(app.diskfiles.is_acquired(A_X), 'a parked tab holds nothing');

	app.projects.add(plain_info(A));
	app.intents.project_activate({ root: A });
	const restored = app.workspaces.get(A)!;
	assert.strictEqual(restored.active_group.id, a_group_id);
	assert.deepEqual(tab_paths(), [A_X, A_Y]);
	assert.strictEqual(app.diskfiles.selected_path, A_X);
	assert.isTrue(restored.panes.panel.show, 'its layout too');
	assert.isTrue(app.diskfiles.is_acquired(A_X), 'its tabs hold their files again');
});

test("each project's tab of a file keeps its own compare, under a nested root", () => {
	const N = dir('/a/n/');
	const N_F = at('/a/n/f.txt');
	app.projects.add(plain_info(N));
	write_diskfile(app, N_F, N);
	app.intents.tab_open({ tab: { kind: 'file', path: N_F }, permanent: true });
	const a_tab = app.diskfiles.editor.active_group.get({ kind: 'file', path: N_F })!;
	app.intents.project_activate({ root: N });
	app.intents.tab_open({ tab: { kind: 'file', path: N_F }, permanent: true });
	const n_tab = app.diskfiles.editor.active_group.get({ kind: 'file', path: N_F })!;
	app.intents.file_compare_set({ tab: { kind: 'file', path: N_F }, base: 'disk' });
	assert.notStrictEqual(a_tab, n_tab);
	assert.isNull(a_tab.compare_base, "the outer project's tab doesn't compare");
	app.intents.project_activate({ root: A });

	app.intents.tab_close({ tab: { kind: 'file', path: N_F } });

	assert.strictEqual(n_tab.compare_base, 'disk', "the nested project's tab still compares");
	assert.isTrue(n_tab.comparing);
});

test("parking a project's tabs keeps their view state for its reopen, while a parent root keeps the file", () => {
	const P = dir('/p/');
	const Q = dir('/p/q/');
	const Q_F = at('/p/q/f.txt');
	const address = { kind: 'file', path: Q_F } as const;
	app.projects.add(plain_info(P));
	app.projects.add(plain_info(Q));
	const f = write_diskfile(app, Q_F, Q);
	app.intents.project_activate({ root: Q });
	app.intents.tab_open({ tab: address, permanent: true });
	app.intents.file_compare_set({ tab: address, base: 'disk' });
	app.intents.markdown_mode_set({ tab: address, mode: 'source' });
	const tab = app.diskfiles.editor.active_group.get(address)!;
	tab.preview_position = { scroll_top: 7, scroll_left: 0 };
	app.intents.project_activate({ root: A });

	app.projects.remove_by_root(Q);

	assert.strictEqual(seed_diskfile(app, Q_F), f, 'the parent root still covers it');
	app.projects.add(plain_info(Q));
	app.intents.project_activate({ root: Q });
	const restored = app.diskfiles.editor.active_group.get(address)!;
	assert.notStrictEqual(restored, tab, 'a new cell, from the parked JSON');
	assert.strictEqual(restored.compare_base, 'disk');
	assert.strictEqual(restored.markdown_mode, 'source');
	assert.deepEqual(restored.preview_position, { scroll_top: 7, scroll_left: 0 });
});

test("parking the shown project's workspace takes its shown tab's positions first", () => {
	app.intents.project_activate({ root: A });
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	const tab = app.diskfiles.editor.active_group.get({ kind: 'file', path: A_X })!;
	const position = {
		selection_start: 2,
		selection_end: 3,
		selection_direction: 'forward',
		scroll_top: 40,
		scroll_left: 0
	} as const;
	// as a mounted view's capturer writes them (`attach_tab_text_position`)
	tab.add_view_capturer(() => (tab.text_position = position));

	app.projects.remove_by_root(A);

	app.projects.add(plain_info(A));
	app.intents.project_activate({ root: A });
	const restored = app.diskfiles.editor.active_group.get({ kind: 'file', path: A_X })!;
	assert.deepEqual(restored.text_position, position);
});

test("a rename follows a closed project's parked tab", () => {
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	app.projects.remove_by_root(A);

	app.diskfiles.editor.move_path(A_X, A_Y);

	app.projects.add(plain_info(A));
	app.intents.project_activate({ root: A });
	assert.deepEqual(tab_paths(), [A_Y]);
	assert.strictEqual(app.diskfiles.selected_path, A_Y);
});

test("a rename onto a parked tab's address keeps the tab already there", () => {
	app.intents.tab_open({ tab: { kind: 'file', path: A_X }, permanent: true });
	app.intents.tab_open({ tab: { kind: 'file', path: A_Y }, permanent: true });
	app.projects.remove_by_root(A);

	app.diskfiles.editor.move_path(A_X, A_Y);

	app.projects.add(plain_info(A));
	app.intents.project_activate({ root: A });
	assert.deepEqual(tab_paths(), [A_Y]);
	assert.strictEqual(app.diskfiles.selected_path, A_Y);
});
