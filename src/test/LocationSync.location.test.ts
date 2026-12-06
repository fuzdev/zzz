// @vitest-environment jsdom

/**
 * The URL as the window's location (`LocationSync`): the focused tab
 * written as it moves — a new entry for a navigation, in place otherwise —
 * and a URL that moves applied as a tab selected or opened.
 */

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { allow_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import { goto } from '$app/navigation';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';
import type { TabAddress } from '#lib/action_specs.ts';
import LocationSync from '#lib/LocationSync.svelte';
import { Workspace } from '#lib/workspace.svelte.ts';
import { WORKSPACE_SNAPSHOT_VERSION, to_workspace_snapshot } from '#lib/workspace_snapshot.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { FAKE_WORKSPACE_API, monkeypatch_zzz_for_tests } from './test_helpers.ts';
import {
	fake_back,
	fake_forward,
	fake_goto,
	fake_history,
	fake_navigating,
	reset_fake_history
} from './fake_app_state.svelte.ts';

vi.mock('$app/navigation', async () => {
	const { fake_goto } = await import('./fake_app_state.svelte.ts');
	// a turn later, as the kit's land after resolving the URL
	return {
		goto: vi.fn(async (url: string | URL, options?: { replace?: boolean }) => {
			await Promise.resolve();
			await fake_goto(url, options);
		})
	};
});
vi.mock('$app/state', async () => {
	const { fake_page, fake_navigating } = await import('./fake_app_state.svelte.ts');
	return { page: fake_page, navigating: fake_navigating };
});

const dir = (path: string): DiskfileDirectoryPath => parse_or_throw(DiskfileDirectoryPath, path);

const HOME = dir('/home/me/');
const A = dir('/home/me/a/');

const info = (root: DiskfileDirectoryPath): ProjectInfoJson => ({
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

const SETTINGS: TabAddress = { kind: 'view', view: 'settings' };
const JOBS: TabAddress = { kind: 'view', view: 'jobs' };
const ACTIONS: TabAddress = { kind: 'view', view: 'actions' };

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount> | null;

const settle = async (): Promise<void> => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
	flushSync();
};

const mount_at = async (href: string): Promise<void> => {
	reset_fake_history(href);
	mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: LocationSync, props: {} }
	});
	await settle();
};

/** The history's paths (the project param left off), and the current one's index. */
const paths = (): { paths: Array<string>; index: number } => {
	const { hrefs, index } = fake_history();
	return { paths: hrefs.map((href) => new URL(href).pathname), index };
};

const selected = (): TabAddress | undefined => app.editor.active_group.selected_tab?.address;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.home_dir = HOME;
	app.session_status = 'success';
	app.projects.add(info(A));
	vi.mocked(goto).mockClear();
	target = document.createElement('div');
	document.body.append(target);
	mounted = null;
});
afterEach(() => {
	if (mounted) void unmount(mounted);
	target.remove();
	app.dispose();
	vi.restoreAllMocks();
});

describe('the focused tab written to the URL', () => {
	test('an open or a select is a new entry; a close rewrites in place', async () => {
		await mount_at('http://localhost/?project=~/a');
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		await settle();
		app.intents.tab_open({ tab: JOBS, permanent: true });
		await settle();
		assert.deepEqual(paths(), { paths: ['/', '/settings', '/jobs'], index: 2 });
		app.intents.tab_select({ tab: SETTINGS });
		await settle();
		assert.deepEqual(paths(), { paths: ['/', '/settings', '/jobs', '/settings'], index: 3 });
		app.intents.tab_close({ tab: SETTINGS });
		await settle();
		assert.deepEqual(
			paths(),
			{ paths: ['/', '/settings', '/jobs', '/jobs'], index: 3 },
			'the next tab’s URL in the closed one’s place'
		);
		app.intents.tab_close({ tab: JOBS });
		await settle();
		assert.deepEqual(paths(), { paths: ['/', '/settings', '/jobs', '/'], index: 3 }, 'empty: `/`');
	});

	test('the project param rides along', async () => {
		await mount_at('http://localhost/?project=~/a');
		app.intents.tab_open({ tab: SETTINGS });
		await settle();
		assert.strictEqual(fake_history().hrefs.at(-1), 'http://localhost/settings?project=~/a');
	});

	test('no write while a navigation is under way — the latest state once it ends', async () => {
		await mount_at('http://localhost/?project=~/a');
		fake_navigating.type = 'link';
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		await settle();
		app.intents.tab_open({ tab: JOBS, permanent: true });
		await settle();
		assert.strictEqual(vi.mocked(goto).mock.calls.length, 0, 'held');
		fake_navigating.type = null;
		await settle();
		assert.deepEqual(paths(), { paths: ['/', '/jobs'], index: 1 }, 'one write, a push');
	});

	test('off the workbench the page is kept, only the param written', async () => {
		await mount_at('http://localhost/about');
		assert.deepEqual(paths(), { paths: ['/about'], index: 0 });
		assert.strictEqual(fake_history().hrefs[0], 'http://localhost/about?project=~/a');
		// a tab change that isn't the user's opening one: the sync leaves the page shown
		app.editor.active_group.preview(SETTINGS);
		await settle();
		assert.deepEqual(paths(), { paths: ['/about'], index: 0 }, 'the hidden area’s tab not written');
		// `tab_open` from there goes to the tab it opened, rather than opening it out of sight
		app.intents.tab_open({ tab: JOBS });
		await settle();
		assert.deepEqual(paths(), { paths: ['/about', '/jobs'], index: 1 });
		assert.deepEqual(selected(), JOBS);
	});
});

describe('the URL applied to the window', () => {
	test('back and forward select the tab where it’s open, writing nothing', async () => {
		await mount_at('http://localhost/?project=~/a');
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		await settle();
		app.intents.tab_open({ tab: JOBS, permanent: true });
		await settle();
		const writes = vi.mocked(goto).mock.calls.length;
		fake_back();
		await settle();
		assert.deepEqual(selected(), SETTINGS);
		fake_forward();
		await settle();
		assert.deepEqual(selected(), JOBS);
		assert.strictEqual(vi.mocked(goto).mock.calls.length, writes);
		assert.deepEqual(paths(), { paths: ['/', '/settings', '/jobs'], index: 2 });
	});

	test('back onto a closed tab’s URL opens it as a preview', async () => {
		await mount_at('http://localhost/?project=~/a');
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		await settle();
		app.intents.tab_open({ tab: JOBS, permanent: true });
		await settle();
		app.intents.tab_close({ tab: SETTINGS });
		await settle();
		fake_back();
		await settle();
		assert.deepEqual(selected(), SETTINGS);
		assert.strictEqual(app.editor.active_group.preview_tab?.address.kind, 'view');
	});

	test('a load opens its location’s tab', async () => {
		await mount_at('http://localhost/settings?project=~/a');
		assert.deepEqual(selected(), SETTINGS);
		assert.deepEqual(paths(), { paths: ['/settings'], index: 0 }, 'nothing written');
	});

	test('a link clicked opens its tab, the link’s entry the only one', async () => {
		await mount_at('http://localhost/?project=~/a');
		await fake_goto('http://localhost/actions?project=~/a');
		await settle();
		assert.deepEqual(selected(), ACTIONS);
		assert.deepEqual(paths(), { paths: ['/', '/actions'], index: 1 });
	});

	test('a bare /chats or /files shows the view in the sidebar, then names the location', async () => {
		await mount_at('http://localhost/settings?project=~/a');
		await fake_goto('http://localhost/chats?project=~/a');
		await settle();
		assert.isTrue(app.workspace.panes.sidebar.show);
		assert.strictEqual(app.workspace.sidebar_view, 'chats');
		assert.deepEqual(paths(), { paths: ['/settings', '/settings'], index: 1 }, 'in place');
		await fake_goto('http://localhost/files?project=~/a');
		await settle();
		assert.strictEqual(app.workspace.sidebar_view, 'files');
		assert.deepEqual(
			app.recent_intents.entries.map((e) => e.method).includes('sidebar_toggle'),
			false
		);
	});

	test('`/` beside open tabs is home’s tab; with none, the empty area', async () => {
		await mount_at('http://localhost/?project=~/a');
		assert.isUndefined(selected());
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		await settle();
		fake_back();
		await settle();
		assert.deepEqual(selected(), { kind: 'view', view: 'home' });
	});

	test('a file’s URL opens its tab under the project’s root', async () => {
		const path = parse_or_throw(DiskfilePath, '/home/me/a/src/a b.ts');
		await mount_at('http://localhost/files/src/a%20b.ts?project=~/a');
		assert.deepEqual(selected(), { kind: 'file', path });
		app.intents.tab_open({ tab: SETTINGS });
		await settle();
		fake_back();
		await settle();
		assert.deepEqual(selected(), { kind: 'file', path });
	});

	test('applying a URL is no gesture: the next write in place', async () => {
		await mount_at('http://localhost/?project=~/a');
		await fake_goto('http://localhost/actions?project=~/a');
		await settle();
		app.intents.tab_close({ tab: ACTIONS });
		await settle();
		assert.deepEqual(paths(), { paths: ['/', '/'], index: 1 });
	});
});

describe('the saved workspaces', () => {
	test('the URL waits for them to resume, then its location wins over their selected tab', async () => {
		// A's saved workspace: settings and jobs open, jobs selected
		const scratch = new Frontend();
		const saved_workspace = new Workspace({ app: scratch, json: { root: A } });
		saved_workspace.active_group.open(SETTINGS);
		saved_workspace.active_group.open(JOBS);
		const saved = {
			version: WORKSPACE_SNAPSHOT_VERSION,
			data: JSON.parse(JSON.stringify(to_workspace_snapshot(scratch, saved_workspace)))
		};
		scratch.dispose();
		const releases: Array<() => void> = [];
		(app as unknown as { api: unknown }).api = {
			...FAKE_WORKSPACE_API,
			workspace_load: async ({ root }: { root: string | null }) => {
				await new Promise<void>((resolve) => releases.push(resolve));
				return { ok: true, value: { workspace: root === A ? saved : null } };
			}
		};
		app.workspaces.start_persistence();
		await mount_at('http://localhost/actions?project=~/a');
		assert.isUndefined(selected(), 'nothing applied while they load');
		assert.deepEqual(paths(), { paths: ['/actions'], index: 0 }, 'nothing written');

		for (const release of releases.splice(0)) release();
		await settle();
		assert.deepEqual(selected(), ACTIONS, 'the URL’s location, over the saved selection');
		const opened = app.editor.active_group.ordered_tabs.map((tab) => tab.address);
		assert.deepEqual(opened.slice(0, 2), [SETTINGS, JOBS], 'the saved tabs kept');
		assert.deepEqual(paths(), { paths: ['/actions'], index: 0 });
	});
});

describe('a terminal tab’s location', () => {
	test('named by the daemon id, rewritten in place by a restart; back finds it by an earlier id', async () => {
		await mount_at('http://localhost/?project=~/a');
		const terminal = app.terminals.add({
			command: 'sh',
			status: 'exited',
			terminal_id: create_uuid()
		});
		const first_id = terminal.terminal_id!;
		app.intents.terminal_move({ id: terminal.id, to: 'editor' });
		await settle();
		assert.deepEqual(paths(), { paths: ['/', `/terminals/${first_id}`], index: 1 });
		// a restart: the cell's new process, with no daemon id (the spawn fails for want of a transport)
		allow_logged_error('no transport available', 'the test runs without a transport');
		allow_logged_error('terminal_create failed', 'the spawn fails for want of a transport');
		void app.terminals.restart(terminal);
		await settle();
		assert.deepEqual(
			paths(),
			{ paths: ['/', `/terminals/${terminal.id}`], index: 1 },
			'the cell’s id while it has none, in place'
		);
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		await settle();
		fake_back();
		await settle();
		assert.deepEqual(selected(), { kind: 'terminal', id: terminal.id });
	});

	test('focused in the group showing it, never moved; a dead id opens a tab saying so', async () => {
		await mount_at('http://localhost/?project=~/a');
		const terminal = app.terminals.add({
			command: 'sh',
			status: 'exited',
			terminal_id: create_uuid()
		});
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		app.intents.terminal_move({ id: terminal.id, to: 'editor' });
		const [first] = app.workspace.groups;
		assert.ok(first);
		app.intents.group_split({ tab: SETTINGS });
		await settle();
		const second = app.editor.active_group;
		assert.notStrictEqual(second, first);
		// a link to the terminal, by its daemon id: focused where it is
		reset_fake_history(`http://localhost/terminals/${terminal.terminal_id}?project=~/a`);
		await settle();
		assert.strictEqual(app.editor.active_group, first);
		assert.deepEqual(selected(), { kind: 'terminal', id: terminal.id });
		assert.isUndefined(second.get({ kind: 'terminal', id: terminal.id }));

		const dead = create_uuid();
		reset_fake_history(`http://localhost/terminals/${dead}?project=~/a`);
		await settle();
		assert.deepEqual(selected(), { kind: 'terminal', id: dead });
		assert.strictEqual(app.editor.active_group.selected_tab?.key, `terminal:${dead}`);
	});
});
