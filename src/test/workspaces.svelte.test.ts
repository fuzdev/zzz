import { test, describe, beforeEach, afterEach, assert } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { PANE_SIZES } from '#lib/workspace.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';
import { is_terminal_listed, to_terminal_project_root } from '#lib/terminals.svelte.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { calls_of, flush, result_ok, stub_terminal_api } from './terminal_test_helpers.ts';
import { write_diskfile } from './diskfile_tree_test_helpers.ts';

/** The window's workspace per project: layout, explorer, and the panel's terminals swap with it. */

const dir = (path: string): DiskfileDirectoryPath => parse_or_throw(DiskfileDirectoryPath, path);

const A = dir('/a/');
const B = dir('/b/');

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
});
afterEach(() => {
	app.dispose();
});

describe('the workspace', () => {
	test('with no project, the window shows the unscoped workspace; a first project takes its layout', () => {
		assert.strictEqual(app.workspace, app.workspaces.unscoped);
		app.intents.nav_toggle({ show: false });
		app.intents.pane_resize({ pane: 'panel', size: 400 });
		app.intents.diskfile_details_toggle({ show: false });
		app.intents.diff_split_toggle({ split: true });
		app.intents.explorer_mode_set({ mode: 'tree' });
		app.projects.add(plain_info(A));
		const workspace = app.workspaces.get(A)!;
		assert.strictEqual(app.workspace, workspace, 'the active project’s');
		assert.notStrictEqual(workspace, app.workspaces.unscoped);
		assert.strictEqual(workspace.root, A);
		assert.isFalse(workspace.show_nav);
		assert.strictEqual(workspace.panes.panel.size, 400);
		assert.isFalse(workspace.show_diskfile_details);
		assert.isTrue(workspace.diff_split);
		assert.strictEqual(workspace.explorer_mode, 'tree');
	});

	test('each project keeps its own layout, and switching project swaps it', () => {
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B)); // copies A's, which is still the shown one
		assert.strictEqual(app.workspace.root, A);

		app.intents.nav_toggle({ show: false });
		app.intents.auxbar_toggle({ show: true });
		app.intents.panel_toggle({ show: true });
		app.intents.pane_resize({ pane: 'sidebar', size: 300 });
		app.intents.diskfile_details_toggle({ show: false });
		app.intents.diff_split_toggle({ split: true });
		app.intents.explorer_mode_set({ mode: 'list' });
		app.intents.sidebar_toggle({ view: 'chats' });

		assert.deepEqual(app.intents.project_activate({ root: B }), { found: true });
		const b = app.workspace;
		assert.strictEqual(b.root, B);
		assert.isTrue(b.show_nav, 'B took A’s layout before A changed');
		assert.isFalse(b.panes.auxbar.show);
		assert.isFalse(b.panes.panel.show);
		assert.strictEqual(b.panes.sidebar.size, PANE_SIZES.sidebar.initial);
		assert.strictEqual(b.sidebar_view, 'files');
		assert.isTrue(b.show_diskfile_details);
		assert.isFalse(b.diff_split);
		assert.strictEqual(b.explorer_mode, 'tree');
		app.intents.pane_resize({ pane: 'sidebar', size: 200 });

		app.intents.project_activate({ root: A });
		const a = app.workspace;
		assert.strictEqual(a.root, A);
		assert.isFalse(a.show_nav);
		assert.isTrue(a.panes.auxbar.show);
		assert.isTrue(a.panes.panel.show);
		assert.strictEqual(a.panes.sidebar.size, 300);
		assert.strictEqual(a.sidebar_view, 'chats');
		assert.isFalse(a.show_diskfile_details);
		assert.isTrue(a.diff_split);
		assert.strictEqual(a.explorer_mode, 'list');
		assert.strictEqual(app.workspaces.get(B)!.panes.sidebar.size, 200);
	});

	test('closing a project drops its workspace, the window showing the next project’s', () => {
		const a = app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		app.projects.remove(a.id);
		assert.isUndefined(app.workspaces.get(A));
		assert.strictEqual(app.workspace, app.workspaces.get(B));
		app.intents.panel_toggle({ show: true });
		app.intents.nav_toggle({ show: false });
		app.projects.remove(app.projects.get_by_root(B)!.id);
		assert.strictEqual(app.workspace, app.workspaces.unscoped);
		assert.isTrue(app.workspace.panes.panel.show, 'the last one’s layout kept');
		assert.isFalse(app.workspace.show_nav);
	});

	test('closing a project never shown leaves the window’s layout as it is', () => {
		app.projects.add(plain_info(A), { activate: false }); // another window's open, say
		assert.strictEqual(app.workspace, app.workspaces.unscoped);
		app.intents.panel_toggle({ show: true });
		app.projects.remove(app.projects.get_by_root(A)!.id);
		assert.isTrue(app.workspace.panes.panel.show);
	});
});

describe('the explorer', () => {
	test('lists and shows as roots the app directory and the active project alone', () => {
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		write_diskfile(app, '/a/x.md', A);
		write_diskfile(app, '/b/y.md', B);
		write_diskfile(app, '/z/z.md', '/z/');
		assert.deepEqual(app.diskfiles.explorer_roots, [dir('/z/'), A]);
		assert.deepEqual(
			app.diskfiles.explorer_listed.map((record) => record.id),
			['/a/x.md', '/z/z.md']
		);
		assert.deepEqual(
			app.diskfiles.explorer.tree.rows.filter((row) => row.kind === 'root').map((row) => row.path),
			['/z/', A]
		);
		app.intents.project_activate({ root: B });
		app.workspace.set_explorer_mode('list');
		assert.deepEqual(app.diskfiles.explorer_roots, [dir('/z/'), B]);
		assert.deepEqual(
			app.diskfiles.explorer_listed.map((record) => record.id),
			['/b/y.md', '/z/z.md']
		);
		assert.isFalse(
			app.intents.file_reveal({ path: parse_or_throw(DiskfilePath, '/a/x.md') }).revealed,
			'not in the tree'
		);
		assert.strictEqual(app.workspace.explorer_mode, 'list', 'another project’s file leaves it be');
		assert.isTrue(
			app.intents.file_reveal({ path: parse_or_throw(DiskfilePath, '/b/y.md') }).revealed
		);
		assert.strictEqual(app.workspace.explorer_mode, 'tree');
	});

	test('a held file under no open root stays in every project’s list', () => {
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		write_diskfile(app, '/gone/kept.md', '/gone/'); // a closed project's kept draft, say
		assert.isTrue(app.diskfiles.explorer_listed.some((record) => record.id === '/gone/kept.md'));
		app.intents.project_activate({ root: B });
		assert.isTrue(app.diskfiles.explorer_listed.some((record) => record.id === '/gone/kept.md'));
	});

	test('each workspace keeps its tree’s expanded folders and active row', () => {
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		write_diskfile(app, '/a/d/x.md', A);
		write_diskfile(app, '/b/e/y.md', B);
		const { tree } = app.diskfiles.explorer;
		assert.isTrue(tree.reveal('/a/d/x.md'));
		assert.isTrue(tree.expanded.has('/a/d/'));
		const active_a = tree.active_key;
		assert.isNotNull(active_a);

		app.intents.project_activate({ root: B });
		assert.strictEqual(tree.expanded.size, 0, 'B’s own');
		assert.isNull(tree.active_key);
		assert.isTrue(tree.reveal('/b/e/y.md'));

		app.intents.project_activate({ root: A });
		assert.deepEqual(Array.from(tree.expanded), ['/a/d/']);
		assert.strictEqual(tree.active_key, active_a);
		assert.strictEqual(tree.active_row?.path, '/a/d/x.md');
	});
});

describe('the panel’s terminals', () => {
	test('a terminal is listed where the active root holds it, or where no open root does', () => {
		const roots = [dir('/a/'), dir('/a/b/'), dir('/c/')];
		assert.isTrue(is_terminal_listed('/a/b/x', dir('/a/'), roots), 'a nested root’s too');
		assert.isTrue(is_terminal_listed('/a/b', dir('/a/b/'), roots));
		assert.isFalse(is_terminal_listed('/a/x', dir('/a/b/'), roots), 'the outer root’s');
		assert.isFalse(is_terminal_listed('/c', dir('/a/'), roots));
		assert.isFalse(is_terminal_listed('/a/bc', dir('/a/b/'), roots), 'a sibling, not inside');
		assert.isTrue(is_terminal_listed('/d', dir('/a/'), roots), 'no project’s');
		assert.isTrue(is_terminal_listed(undefined, dir('/a/'), roots), 'the daemon’s folder');
		assert.isFalse(is_terminal_listed('/c', null, roots));
		assert.isTrue(is_terminal_listed('/d', null, roots));
	});

	test('the project to switch to for a terminal is the innermost open root holding its cwd', () => {
		const roots = [dir('/a/'), dir('/a/b/'), dir('/c/')];
		assert.strictEqual(to_terminal_project_root('/a/b', roots), '/a/b/');
		assert.strictEqual(to_terminal_project_root('/a/b/x/', roots), '/a/b/');
		assert.strictEqual(to_terminal_project_root('/a/bc', roots), '/a/', 'a sibling, not inside');
		assert.strictEqual(to_terminal_project_root('/a', roots), '/a/');
		assert.isNull(to_terminal_project_root('/d/', roots));
		assert.isNull(to_terminal_project_root(undefined, roots), 'the daemon’s folder');
		assert.isNull(to_terminal_project_root('/a/', []));
	});

	test('the panel lists the active project’s and no project’s, each workspace its own shown one', () => {
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		const a1 = app.terminals.add({ command: 'a1', cwd: '/a', status: 'exited' });
		const b1 = app.terminals.add({ command: 'b1', cwd: '/b/sub', status: 'exited' });
		const none = app.terminals.add({ command: 'none', status: 'exited' });
		const a2 = app.terminals.add({ command: 'a2', cwd: '/a/x/', status: 'exited' });
		const elsewhere = app.terminals.add({ command: 'out', cwd: '/elsewhere', status: 'exited' });

		assert.deepEqual(app.terminals.listed, [a1, none, a2, elsewhere]);
		assert.strictEqual(app.terminals.active, a1, 'the first, none picked');
		assert.deepEqual(app.intents.terminal_select({ id: a2.id }), { found: true });
		assert.deepEqual(app.intents.terminal_select({ id: b1.id }), { found: false }, 'B’s');
		assert.strictEqual(app.terminals.active, a2);

		app.intents.project_activate({ root: B });
		assert.deepEqual(app.terminals.listed, [b1, none, elsewhere]);
		assert.strictEqual(app.terminals.active, b1);
		app.intents.terminal_select({ id: none.id });
		assert.strictEqual(app.terminals.active, none);

		app.intents.project_activate({ root: A });
		assert.strictEqual(app.terminals.active, a2, 'A’s pick kept');

		// a project closed, its terminals belong to none and show in every panel
		app.projects.remove(app.projects.get_by_root(B)!.id);
		assert.deepEqual(app.terminals.listed, [a1, b1, none, a2, elsewhere]);
	});

	test('a terminal under nested open roots is listed in both, so a new one in the focused repo shows', () => {
		stub_terminal_api(app);
		const registry = dir('/dev/');
		const repo = dir('/dev/zzz/');
		app.projects.add(plain_info(registry));
		app.projects.add(plain_info(repo));
		const { id } = app.intents.terminal_open({ cwd: '/dev/zzz' });
		const terminal = app.terminals.items.get(id!)!;
		assert.strictEqual(app.projects.active?.root, registry, 'no switch');
		assert.strictEqual(app.terminals.active, terminal);
		app.intents.project_activate({ root: repo });
		assert.include(app.terminals.listed, terminal);
	});

	test('showing another project’s terminal switches to its project', () => {
		stub_terminal_api(app);
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		app.intents.project_activate({ root: B });
		const b1 = app.terminals.add({ command: 'b1', cwd: '/b', status: 'exited' });
		app.intents.terminal_select({ id: b1.id });
		const requests = app.terminals.focus_requests;
		const { id } = app.intents.terminal_open({ cwd: '/a/sub' });
		assert.strictEqual(app.projects.active?.root, A);
		assert.strictEqual(app.terminals.active?.id, id);
		assert.isTrue(app.workspace.panes.panel.show);
		assert.strictEqual(app.terminals.focus_requests, requests + 1);
		assert.strictEqual(app.workspaces.get(B)!.active_terminal_id, b1.id, 'B’s pick untouched');
	});

	test('removing the shown terminal shows the next listed one, skipping another project’s', async () => {
		stub_terminal_api(app);
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		const a1 = app.terminals.add({ command: 'a1', cwd: '/a', status: 'exited' });
		app.terminals.add({ command: 'b1', cwd: '/b', status: 'exited' });
		const a2 = app.terminals.add({ command: 'a2', cwd: '/a', status: 'exited' });
		app.intents.terminal_select({ id: a1.id });
		await app.intents.terminal_remove({ id: a1.id });
		assert.strictEqual(app.workspace.active_terminal_id, a2.id);
		assert.strictEqual(app.terminals.active, a2);
	});

	test('a preset runs once per project — the project its terminal starts in', async () => {
		const calls = stub_terminal_api(app);
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		const preset = app.terminal_presets.add({ name: 'dev', command: 'gro', args: ['dev'] });
		const spawn = async (): Promise<void> => {
			calls_of(calls, 'terminal_create')
				.at(-1)!
				.resolve(result_ok({ terminal_id: create_uuid() }));
			await flush();
		};

		const { id: in_a } = app.intents.terminal_preset_run({ preset_id: preset.id });
		await spawn();
		assert.strictEqual(app.terminals.items.get(in_a!)!.cwd, '/a');

		app.intents.project_activate({ root: B });
		const { id: in_b } = app.intents.terminal_preset_run({ preset_id: preset.id });
		await spawn();
		assert.notStrictEqual(in_b, in_a, 'B runs its own');
		assert.strictEqual(app.terminals.active?.id, in_b);
		assert.deepEqual(app.intents.terminal_preset_run({ preset_id: preset.id }), { id: in_b });

		// a preset with its own cwd runs in that cwd's project, switching to it, once
		const pinned = app.terminal_presets.add({ name: 'w', command: 'ls', args: [], cwd: '/a/w' });
		const { id: pinned_id } = app.intents.terminal_preset_run({ preset_id: pinned.id });
		await spawn();
		assert.strictEqual(app.projects.active?.root, A);
		assert.strictEqual(app.terminals.active?.id, pinned_id);
		app.intents.project_activate({ root: B });
		const creates = calls_of(calls, 'terminal_create').length;
		assert.deepEqual(app.intents.terminal_preset_run({ preset_id: pinned.id }), { id: pinned_id });
		assert.strictEqual(calls_of(calls, 'terminal_create').length, creates);
		assert.strictEqual(app.projects.active?.root, A);
	});

	test('a preset never takes a terminal of no project for this project’s run', async () => {
		const calls = stub_terminal_api(app);
		const spawn = async (): Promise<void> => {
			calls_of(calls, 'terminal_create')
				.at(-1)!
				.resolve(result_ok({ terminal_id: create_uuid() }));
			await flush();
		};
		const preset = app.terminal_presets.add({ name: 'dev', command: 'gro', args: ['dev'] });
		// run with no project open: in the daemon's folder
		const { id: unrooted } = app.intents.terminal_preset_run({ preset_id: preset.id });
		await spawn();
		app.projects.add(plain_info(A));
		app.projects.add(plain_info(B));
		const { id: in_a } = app.intents.terminal_preset_run({ preset_id: preset.id });
		await spawn();
		assert.notStrictEqual(in_a, unrooted, 'A runs its own');
		assert.strictEqual(app.terminals.items.get(in_a!)!.cwd, '/a');
		// A closed, its terminal is no project's — B still runs its own
		app.projects.remove(app.projects.get_by_root(A)!.id);
		const { id: in_b } = app.intents.terminal_preset_run({ preset_id: preset.id });
		await spawn();
		assert.notStrictEqual(in_b, in_a);
		assert.strictEqual(app.terminals.items.get(in_b!)!.cwd, '/b');
	});
});
