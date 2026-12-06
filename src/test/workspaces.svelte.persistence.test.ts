// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { expect_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';
import type { SavedWorkspace, WorkspaceSaveInput } from '#lib/action_specs.ts';
import { Workspace } from '#lib/workspace.svelte.ts';
import { WORKSPACE_SAVE_DEBOUNCE } from '#lib/workspaces.svelte.ts';
import {
	WORKSPACE_SNAPSHOT_VERSION,
	from_saved_workspace,
	to_workspace_snapshot
} from '#lib/workspace_snapshot.ts';
import WorkspaceSync from '#lib/WorkspaceSync.svelte';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { flush } from './terminal_test_helpers.ts';

/**
 * The saved workspaces: the snapshot a workspace saves and resumes as, the
 * resume when persistence starts or a project opens, and the debounced save.
 */

const dir = (path: string): DiskfileDirectoryPath => parse_or_throw(DiskfileDirectoryPath, path);
const file = (path: string): DiskfilePath => parse_or_throw(DiskfilePath, path);

const A = dir('/a/');
const B = dir('/b/');
const A_FILE = file('/a/x.md');
const A_OTHER = file('/a/y.md');

const plain_info = (root: DiskfileDirectoryPath): ProjectInfoJson => ({
	root,
	name: root,
	opened_at: '2026-12-06T00:00:00.000Z',
	kind: 'plain_dir',
	registry_path: null,
	fallback: null,
	entries: [],
	focused: [root],
	ignored: {},
	rev: 1
});

/** A fake daemon's saved workspaces, by root (`''` for `null`), with each call recorded. */
interface FakeDaemon {
	saved: Map<string, SavedWorkspace>;
	loads: Array<DiskfileDirectoryPath | null>;
	saves: Array<WorkspaceSaveInput>;
	/** When set, each load waits for the test to call it. */
	hold: Array<() => void> | null;
	fail_loads: boolean;
}

let app: Frontend;
let daemon: FakeDaemon;

const key = (root: DiskfileDirectoryPath | null): string => root ?? '';

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.zzz_dir = '/z/';
	daemon = { saved: new Map(), loads: [], saves: [], hold: null, fail_loads: false };
	(app as unknown as { api: unknown }).api = {
		workspace_load: async ({ root }: { root: DiskfileDirectoryPath | null }) => {
			daemon.loads.push(root);
			if (daemon.hold) await new Promise<void>((resolve) => daemon.hold!.push(resolve));
			if (daemon.fail_loads) return { ok: false, error: { code: -32603, message: 'down' } };
			return { ok: true, value: { workspace: daemon.saved.get(key(root)) ?? null } };
		},
		workspace_save: (input: WorkspaceSaveInput) => {
			daemon.saves.push(input);
			daemon.saved.set(key(input.root), { version: input.version, data: input.data });
			return Promise.resolve({ ok: true, value: null });
		},
		// `Projects.open`'s, for the open that awaits the resume
		project_open: ({ path }: { path: DiskfileDirectoryPath }) =>
			Promise.resolve({
				ok: true,
				value: {
					project: plain_info(path),
					focus: null,
					opened: true,
					refused: [],
					watch_status: 'watching',
					files: []
				}
			})
	};
});
afterEach(() => {
	vi.useRealTimers();
	app.dispose();
});

/** What `workspace` would save, as `workspace_load` hands it back. */
const saved_of = (workspace: Workspace): SavedWorkspace => ({
	version: WORKSPACE_SNAPSHOT_VERSION,
	data: JSON.parse(JSON.stringify(to_workspace_snapshot(app, workspace)))
});

/** A workspace at `root` with a saved layout and tabs, saved in the fake daemon. */
const save_a_workspace = (root: DiskfileDirectoryPath | null): void => {
	const scratch = new Frontend();
	const workspace = new Workspace({ app: scratch, json: { root } });
	workspace.resize_pane('panel', 444);
	workspace.toggle_sidebar(true, 'chats');
	workspace.tree_expanded.add('/a/src/');
	workspace.tree_active_key = '/a/src/';
	workspace.active_group.open({ kind: 'file', path: A_FILE });
	daemon.saved.set(key(root), {
		version: WORKSPACE_SNAPSHOT_VERSION,
		data: JSON.parse(JSON.stringify(to_workspace_snapshot(scratch, workspace)))
	});
	scratch.dispose();
};

describe('the snapshot', () => {
	test('keeps the layout, the tabs, and the tree state, and resumes as it was', () => {
		const workspace = app.workspace;
		workspace.resize_pane('sidebar', 222);
		workspace.tree_expanded.add('/z/a/');
		workspace.tree_collapsed_roots.add('/z/');
		workspace.tree_collapsed_all = { expanded: ['/z/b/'], collapsed_roots: [] };
		workspace.tree_active_key = '/z/a/';
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' }, permanent: true });

		// a reload's: a page of its own, as the cells' ids are this one's
		const reloaded = new Frontend();
		const json = from_saved_workspace(reloaded, saved_of(workspace));
		assert.ok(json);
		const resumed = new Workspace({ app: reloaded, json });
		assert.strictEqual(resumed.panes.sidebar.size, 222);
		assert.deepEqual([...resumed.tree_expanded], ['/z/a/']);
		assert.deepEqual([...resumed.tree_collapsed_roots], ['/z/']);
		assert.deepEqual(resumed.tree_collapsed_all, { expanded: ['/z/b/'], collapsed_roots: [] });
		assert.strictEqual(resumed.tree_active_key, '/z/a/');
		assert.deepEqual(resumed.active_group.selected_tab?.address, {
			kind: 'view',
			view: 'settings'
		});
		reloaded.dispose();
	});

	test('the tree’s sets are refilled in place, never replaced — the tree holds them', () => {
		const workspace = app.workspace;
		const expanded = workspace.tree_expanded;
		expanded.add('/old/');
		workspace.set_json({ ...workspace.to_json(), tree_expanded: ['/new/'] });
		assert.strictEqual(workspace.tree_expanded, expanded);
		assert.deepEqual([...expanded], ['/new/']);
	});

	test('drops chat tabs — chats are page memory — the selection moving as a close moves it', () => {
		const group = app.workspace.active_group;
		group.open({ kind: 'file', path: A_FILE });
		group.open({ kind: 'chat', id: create_uuid() });
		const snapshot = to_workspace_snapshot(app, app.workspace);
		const [saved_group] = snapshot.workspace.groups;
		assert.ok(saved_group);
		assert.deepEqual(
			saved_group.items.map((tab) => tab.address.kind),
			['file']
		);
		assert.strictEqual(saved_group.selected_tab_id, saved_group.items[0]!.id);
		assert.deepEqual(saved_group.tab_order, [saved_group.items[0]!.id]);
	});

	test('keeps a split row, a group of only chat tabs dropped, the shares scaled on resume', () => {
		const { workspace } = app;
		workspace.active_group.open({ kind: 'file', path: A_FILE });
		const chats = workspace.split_group(workspace.active_group, undefined);
		assert.ok(chats);
		chats.close_tab(chats.selected_tab!.id);
		chats.open({ kind: 'chat', id: create_uuid() });
		const files = workspace.split_group(chats, undefined);
		assert.ok(files);
		files.open({ kind: 'file', path: A_FILE });
		workspace.focus_group(chats);
		const snapshot = to_workspace_snapshot(app, workspace);
		const saved_groups = snapshot.workspace.groups;
		assert.deepEqual(
			saved_groups.map((g) => g.id),
			[workspace.groups[0]!.id, files.id],
			'the chats group would resume empty'
		);
		assert.deepEqual(
			saved_groups.map((g) => g.size),
			[0.5, 0.25]
		);
		assert.isNull(snapshot.workspace.active_group_id, 'its active group gone, the first');
		// a reload: the cells are made again in another page
		const reloaded = monkeypatch_zzz_for_tests(new Frontend());
		const saved = { version: WORKSPACE_SNAPSHOT_VERSION, data: snapshot };
		const json = from_saved_workspace(reloaded, saved);
		assert.ok(json);
		const resumed = new Workspace({ app: reloaded, json });
		assert.deepEqual(
			resumed.groups.map((g) => g.size),
			[2 / 3, 1 / 3]
		);
		assert.strictEqual(resumed.active_group, resumed.groups[0]);
		resumed.dispose();
		reloaded.dispose();
	});

	test('keeps the panel’s terminal by its daemon id, bound again only while it runs', () => {
		const terminal_id = create_uuid();
		const terminal = app.terminals.add({ command: 'sh', terminal_id });
		app.workspace.active_terminal_id = terminal.id;
		const snapshot = to_workspace_snapshot(app, app.workspace);
		assert.isNull(snapshot.workspace.active_terminal_id, 'not the cell id, which a reload remakes');
		assert.strictEqual(snapshot.terminal_id, terminal_id);
		const saved = { version: WORKSPACE_SNAPSHOT_VERSION, data: snapshot };
		assert.strictEqual(from_saved_workspace(app, saved)?.active_terminal_id, terminal.id);

		// a reload: the terminal's cell is a new one, found by its daemon id
		const reloaded = new Frontend();
		const adopted = reloaded.terminals.add({ command: 'sh', terminal_id });
		assert.strictEqual(from_saved_workspace(reloaded, saved)?.active_terminal_id, adopted.id);
		const gone = new Frontend();
		assert.isNull(from_saved_workspace(gone, saved)?.active_terminal_id, 'no longer running');
		reloaded.dispose();
		gone.dispose();
	});

	test('keeps terminal tabs by daemon id: bound again while running, else saying it ended', () => {
		const running_id = create_uuid();
		const ended_id = create_uuid();
		const running = app.terminals.add({ command: 'sh', terminal_id: running_id });
		const ended = app.terminals.add({ command: 'sh', terminal_id: ended_id });
		const starting = app.terminals.add({ command: 'sh' });
		const gone = create_uuid();
		const group = app.workspace.active_group;
		for (const id of [running.id, ended.id, starting.id, gone]) {
			app.intents.tab_open({ tab: { kind: 'terminal', id } });
		}
		const snapshot = to_workspace_snapshot(app, app.workspace);
		const [saved_group] = snapshot.workspace.groups;
		assert.ok(saved_group);
		assert.deepEqual(
			saved_group.items.map((tab) => tab.address),
			[running_id, ended_id, gone].map((id) => ({ kind: 'terminal' as const, id })),
			'by daemon id; one starting has none to keep, and a gone one keeps its id'
		);
		assert.strictEqual(saved_group.selected_tab_id, group.get({ kind: 'terminal', id: gone })?.id);

		const reloaded = monkeypatch_zzz_for_tests(new Frontend());
		const adopted = reloaded.terminals.add({ command: 'sh', terminal_id: running_id });
		const json = from_saved_workspace(reloaded, {
			version: WORKSPACE_SNAPSHOT_VERSION,
			data: snapshot
		});
		assert.ok(json);
		assert.deepEqual(
			json.groups[0]?.items.map((tab) => tab.address),
			[adopted.id, ended_id, gone].map((id) => ({ kind: 'terminal' as const, id }))
		);
		reloaded.dispose();
	});

	test('a terminal tab or the panel’s pick, restarting, keeps its last daemon id', () => {
		// the new process's spawn never answers: the terminal stays restarting
		(app.api as unknown as Record<string, unknown>).terminal_create = () => new Promise(() => {});
		const terminal_id = create_uuid();
		const terminal = app.terminals.add({ command: 'sh', status: 'exited', terminal_id });
		app.intents.tab_open({ tab: { kind: 'terminal', id: terminal.id } });
		void app.terminals.restart(terminal);
		assert.isNull(terminal.terminal_id, 'restarting');
		const [group] = to_workspace_snapshot(app, app.workspace).workspace.groups;
		assert.deepEqual(
			group?.items.map((tab) => tab.address),
			[{ kind: 'terminal', id: terminal_id }]
		);
		// the panel's pick too
		const panel_id = create_uuid();
		const panel = app.terminals.add({ command: 'sh', status: 'exited', terminal_id: panel_id });
		app.workspace.active_terminal_id = panel.id;
		void app.terminals.restart(panel);
		assert.strictEqual(to_workspace_snapshot(app, app.workspace).terminal_id, panel_id);
	});

	test('one saved at another version, or that doesn’t parse, is dropped', () => {
		const saved = saved_of(app.workspace);
		assert.ok(from_saved_workspace(app, saved));
		assert.isNull(from_saved_workspace(app, { ...saved, version: WORKSPACE_SNAPSHOT_VERSION + 1 }));
		assert.isNull(from_saved_workspace(app, { ...saved, data: { workspace: { panes: 1 } } }));
		assert.isNull(from_saved_workspace(app, { ...saved, data: { ...saved.data, extra: 1 } }));
	});
});

describe('the resume', () => {
	test('starts with the session: the window’s and each open project’s, the URL waiting meanwhile', async () => {
		save_a_workspace(null);
		save_a_workspace(A);
		app.projects.add(plain_info(A));
		daemon.hold = [];
		assert.deepEqual(daemon.loads, [], 'nothing before the session');
		app.workspaces.start_persistence();
		await flush();
		assert.sameMembers(daemon.loads, [null, A]);
		assert.isTrue(app.workspaces.resuming);
		for (const release of daemon.hold.splice(0)) release();
		await flush();
		assert.isFalse(app.workspaces.resuming);
		for (const workspace of [app.workspaces.unscoped, app.workspaces.get(A)!]) {
			assert.strictEqual(workspace.panes.panel.size, 444);
			assert.strictEqual(workspace.sidebar_view, 'chats');
			assert.deepEqual([...workspace.tree_expanded], ['/a/src/']);
			assert.deepEqual(workspace.active_group.selected_tab?.address, {
				kind: 'file',
				path: A_FILE
			});
		}
		assert.strictEqual(app.workspaces.get(A)!.root, A, 'its root kept');
		app.workspaces.start_persistence();
		await flush();
		assert.strictEqual(daemon.loads.length, 2, 'once');
	});

	test('a project opened later resumes before its open returns, so what it opens lands there', async () => {
		save_a_workspace(A);
		app.workspaces.start_persistence();
		await flush();
		daemon.hold = [];
		let size_at_return: number | undefined;
		const opening = app.projects.open(A).then((result) => {
			assert.ok(result.ok);
			size_at_return = app.workspaces.get(A)!.panes.panel.size;
		});
		await flush();
		assert.isUndefined(size_at_return, 'still resuming');
		for (const release of daemon.hold.splice(0)) release();
		await opening;
		assert.strictEqual(size_at_return, 444, 'resumed by the time it returned');
	});

	test('a saved terminal tab another workspace shows now is dropped, and saved so', async () => {
		vi.useFakeTimers();
		const terminal_id = create_uuid();
		const terminal = app.terminals.add({ command: 'sh', status: 'running', terminal_id });
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		await app.projects.open(A);
		app.intents.terminal_move({ id: terminal.id, to: 'editor' });
		// B's saved workspace names the same terminal, with a file beside it
		const scratch = new Frontend();
		const saved = new Workspace({ app: scratch, json: { root: B } });
		saved.active_group.open({ kind: 'terminal', id: terminal_id });
		saved.active_group.open({ kind: 'file', path: A_FILE });
		daemon.saved.set(key(B), {
			version: WORKSPACE_SNAPSHOT_VERSION,
			data: JSON.parse(
				JSON.stringify({ ...to_workspace_snapshot(scratch, saved), terminal_id: null })
			)
		});
		scratch.dispose();
		await app.projects.open(B);
		const b = app.workspaces.get(B);
		assert.ok(b);
		assert.isUndefined(b.active_group.get({ kind: 'terminal', id: terminal.id }), 'A keeps it');
		assert.ok(b.active_group.get({ kind: 'file', path: A_FILE }));
		const saves = daemon.saves.length;
		app.workspaces.save(b);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.strictEqual(daemon.saves.length, saves + 1, 'the dropped tab saved away');
	});

	test('nothing saved leaves it as made; a failed load leaves it unsaved', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(app.workspaces.resume_status_of(app.workspaces.unscoped), 'resumed');

		daemon.fail_loads = true;
		expect_logged_error('[workspaces] failed to load the saved workspace');
		app.projects.add(plain_info(B));
		await vi.advanceTimersByTimeAsync(0);
		const b = app.workspaces.get(B)!;
		assert.strictEqual(app.workspaces.resume_status_of(b), 'failed');
		b.resize_pane('panel', 300);
		app.workspaces.save(b);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.deepEqual(
			daemon.saves.map((save) => save.root),
			[],
			'never saved over what it couldn’t read'
		);
	});
});

describe('the resume, closed and reopened', () => {
	test('a workspace closed before it resumed loads the saved one on reopen, never saving over it', async () => {
		vi.useFakeTimers();
		save_a_workspace(B);
		const saved = daemon.saved.get(B);
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		// its load failed: closed, then reopened
		daemon.fail_loads = true;
		expect_logged_error('[workspaces] failed to load the saved workspace');
		app.projects.add(plain_info(B));
		await vi.advanceTimersByTimeAsync(0);
		app.workspaces.remove(B);
		daemon.fail_loads = false;
		app.workspaces.add(B);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.deepEqual(daemon.saves, [], 'nothing saved over it');
		assert.strictEqual(daemon.saved.get(B), saved);
		assert.strictEqual(app.workspaces.get(B)!.panes.panel.size, 444, 'the saved one, loaded');

		// its load still under way: closed, then reopened
		daemon.hold = [];
		app.workspaces.remove(B);
		app.workspaces.add(B);
		app.workspaces.remove(B);
		app.workspaces.add(B);
		for (const release of daemon.hold.splice(0)) release();
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.deepEqual(daemon.saves, []);
		assert.strictEqual(app.workspaces.get(B)!.panes.panel.size, 444);
	});

	test('a workspace that resumed parks trusted: its reopen loads nothing', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		app.projects.add(plain_info(A));
		await vi.advanceTimersByTimeAsync(0);
		const loads = daemon.loads.length;
		app.workspaces.remove(A);
		app.workspaces.add(A);
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(daemon.loads.length, loads);
		assert.strictEqual(app.workspaces.resume_status_of(app.workspaces.get(A)!), 'resumed');
	});

	test('a newer build’s snapshot is left alone, unsaved over', async () => {
		vi.useFakeTimers();
		daemon.saved.set('', { version: WORKSPACE_SNAPSHOT_VERSION + 1, data: { future: true } });
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(app.workspaces.resume_status_of(app.workspaces.unscoped), 'failed');
		app.workspaces.unscoped.resize_pane('panel', 300);
		app.workspaces.save(app.workspaces.unscoped);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.deepEqual(daemon.saves, []);
	});

	test('a later session load retries a workspace whose load failed', async () => {
		vi.useFakeTimers();
		save_a_workspace(null);
		daemon.fail_loads = true;
		expect_logged_error('[workspaces] failed to load the saved workspace');
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(app.workspaces.resume_status_of(app.workspaces.unscoped), 'failed');
		daemon.fail_loads = false;
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(app.workspaces.resume_status_of(app.workspaces.unscoped), 'resumed');
		assert.strictEqual(app.workspaces.unscoped.panes.panel.size, 444);
		assert.strictEqual(daemon.loads.length, 2, 'only the failed one again');
	});
});

describe('the retry and the dispose', () => {
	test('a retry keeps a workspace changed since its load failed, saving it over the saved one', async () => {
		vi.useFakeTimers();
		save_a_workspace(null);
		daemon.fail_loads = true;
		expect_logged_error('[workspaces] failed to load the saved workspace');
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const workspace = app.workspaces.unscoped;
		workspace.resize_pane('panel', 300);
		daemon.fail_loads = false;
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(app.workspaces.resume_status_of(workspace), 'resumed');
		assert.strictEqual(workspace.panes.panel.size, 300, 'not replaced');
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE);
		assert.strictEqual(
			from_saved_workspace(app, daemon.saved.get('')!)?.panes.panel.size,
			300,
			'the live one saved'
		);
	});

	test('a retry still applies the saved one over a caret or scroll a view captured', async () => {
		vi.useFakeTimers();
		save_a_workspace(null);
		const tab = app.workspaces.unscoped.active_group.open({ kind: 'file', path: A_OTHER });
		daemon.fail_loads = true;
		expect_logged_error('[workspaces] failed to load the saved workspace');
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		// as a view writes it hiding — no one changed the workspace
		tab.text_position = {
			selection_start: 3,
			selection_end: 3,
			selection_direction: 'none',
			scroll_top: 40,
			scroll_left: 0
		};
		tab.preview_position = { scroll_top: 10, scroll_left: 0 };
		daemon.fail_loads = false;
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(app.workspaces.unscoped.panes.panel.size, 444, 'the saved one');
	});

	test('a change made before a close and reopen still keeps the live one', async () => {
		vi.useFakeTimers();
		save_a_workspace(B);
		app.workspaces.start_persistence();
		daemon.fail_loads = true;
		expect_logged_error('[workspaces] failed to load the saved workspace');
		app.projects.add(plain_info(B));
		await vi.advanceTimersByTimeAsync(0);
		app.workspaces.get(B)!.resize_pane('panel', 300);
		app.workspaces.remove(B);
		daemon.fail_loads = false;
		app.workspaces.add(B);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.strictEqual(app.workspaces.get(B)!.panes.panel.size, 300, 'the live one');
		app.workspaces.save(app.workspaces.get(B)!);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE);
		assert.strictEqual(
			from_saved_workspace(app, daemon.saved.get(B)!)?.panes.panel.size,
			300,
			'saved over the saved one'
		);
	});

	test('a rejected save doesn’t hold back the next', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const api = app.api as unknown as Record<string, unknown>;
		// the first call rejects
		api.workspace_save = (input: WorkspaceSaveInput) => {
			daemon.saves.push(input);
			if (daemon.saves.length === 1) return Promise.reject(new Error('transport exploded'));
			return Promise.resolve({ ok: true, value: null });
		};
		expect_logged_error('[workspaces] failed to save the workspace');
		const workspace = app.workspaces.unscoped;
		workspace.resize_pane('panel', 300);
		app.workspaces.save(workspace);
		app.workspaces.flush();
		workspace.resize_pane('panel', 320);
		app.workspaces.save(workspace);
		app.workspaces.flush();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(daemon.saves.length, 2, 'the second went after the first rejected');
	});

	test('a dispose leaves a resume still loading unapplied', async () => {
		vi.useFakeTimers();
		save_a_workspace(null);
		daemon.hold = [];
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		app.workspaces.dispose();
		for (const release of daemon.hold.splice(0)) release();
		await vi.advanceTimersByTimeAsync(0);
		assert.notStrictEqual(app.workspaces.unscoped.panes.panel.size, 444);
	});
});

describe('the save', () => {
	test('waits for the changes to settle, sends only what moved, and none straight after a resume', async () => {
		vi.useFakeTimers();
		save_a_workspace(null);
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const workspace = app.workspaces.unscoped;
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.strictEqual(daemon.saves.length, 0, 'the resumed snapshot is what’s saved');

		workspace.resize_pane('panel', 300);
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE / 2);
		workspace.resize_pane('panel', 320);
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE - 1);
		assert.strictEqual(daemon.saves.length, 0, 'the debounce restarts');
		await vi.advanceTimersByTimeAsync(1);
		assert.strictEqual(daemon.saves.length, 1);
		const [save] = daemon.saves;
		assert.ok(save);
		assert.isNull(save.root);
		assert.strictEqual(save.version, WORKSPACE_SNAPSHOT_VERSION);
		const resumed = from_saved_workspace(app, { version: save.version, data: save.data });
		assert.strictEqual(resumed?.panes.panel.size, 320);

		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.strictEqual(daemon.saves.length, 1, 'unchanged since');
	});

	test('the same snapshot again keeps its debounce running', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const workspace = app.workspaces.unscoped;
		workspace.resize_pane('panel', 300);
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE - 1);
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(1);
		assert.strictEqual(daemon.saves.length, 1, 'not restarted by an unchanged rerun');
	});

	test('a root’s saves go one after another, so the later commits last', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const resolves: Array<() => void> = [];
		const api = app.api as unknown as Record<string, unknown>;
		api.workspace_save = (input: WorkspaceSaveInput) => {
			daemon.saves.push(input);
			return new Promise((resolve) => resolves.push(() => resolve({ ok: true, value: null })));
		};
		const workspace = app.workspaces.unscoped;
		workspace.resize_pane('panel', 300);
		app.workspaces.save(workspace);
		app.workspaces.flush();
		await vi.advanceTimersByTimeAsync(0);
		workspace.resize_pane('panel', 320);
		app.workspaces.save(workspace);
		app.workspaces.flush();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(daemon.saves.length, 1, 'the second waits for the first');
		resolves.shift()!();
		await vi.advanceTimersByTimeAsync(0);
		assert.strictEqual(daemon.saves.length, 2);
		resolves.shift()!();
	});

	test('one over the cap isn’t sent, and is warned of once', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const workspace = app.workspaces.unscoped;
		for (let i = 0; i < 20_000; i++) workspace.tree_expanded.add(`/z/${'d'.repeat(50)}/${i}/`);
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE);
		workspace.resize_pane('panel', 300);
		app.workspaces.save(workspace);
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE);
		assert.deepEqual(daemon.saves, []);
		assert.strictEqual(
			warn.mock.calls.filter(([message]) => String(message).includes('too large')).length,
			1
		);
	});

	test('a flush takes the shown tabs’ positions first; a dispose drops what waits', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const capture = vi.spyOn(app.workspace, 'capture_views');
		app.workspaces.flush();
		assert.strictEqual(capture.mock.calls.length, 1);

		app.workspace.resize_pane('panel', 300);
		app.workspaces.save(app.workspace);
		app.workspaces.dispose();
		await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE * 2);
		assert.deepEqual(daemon.saves, [], 'nothing sent after the app goes');
	});

	test('a project closing saves its workspace at once, as it parks', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		app.projects.add(plain_info(A));
		await vi.advanceTimersByTimeAsync(0);
		app.workspaces.get(A)!.active_group.open({ kind: 'file', path: A_OTHER });
		app.workspaces.remove(A);
		await vi.advanceTimersByTimeAsync(0);
		assert.deepEqual(
			daemon.saves.map((save) => save.root),
			[A],
			'no debounce'
		);
		const resumed = from_saved_workspace(app, daemon.saved.get(A)!);
		assert.deepEqual(
			resumed?.groups[0]?.items.map((tab) => tab.address),
			[{ kind: 'file', path: A_OTHER }]
		);
	});

	test('WorkspaceSync saves a change once it settles, and sends what waits as the page hides', async () => {
		vi.useFakeTimers();
		app.workspaces.start_persistence();
		await vi.advanceTimersByTimeAsync(0);
		const target = document.createElement('div');
		const mounted = mount(FrontendContextHarness, {
			target,
			props: { app, component: WorkspaceSync, props: {} }
		});
		try {
			flushSync();
			app.intents.pane_resize({ pane: 'panel', size: 333 });
			flushSync();
			await vi.advanceTimersByTimeAsync(WORKSPACE_SAVE_DEBOUNCE);
			assert.strictEqual(daemon.saves.length, 1, 'a change, saved');

			app.intents.pane_resize({ pane: 'panel', size: 350 });
			flushSync();
			assert.strictEqual(daemon.saves.length, 1, 'waiting');
			vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(0);
			assert.strictEqual(daemon.saves.length, 2, 'sent as the page hides, no debounce');
		} finally {
			void unmount(mounted);
		}
	});
});
