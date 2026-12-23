// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';

import {
	install_fake_disk,
	seed_diskfile,
	update_ok,
	type FakeDisk
} from './diskfile_test_helpers.ts';
import { create_project_info } from './project_test_helpers.ts';
import { flush } from './test_helpers.ts';
import { type ApiResult } from './api_test_helpers.ts';

const navigation = vi.hoisted(() => ({ goto: vi.fn((_url: string) => Promise.resolve()) }));
vi.mock('$app/navigation', () => navigation);
const state = vi.hoisted((): { page: { url: URL; route: { id: string | null } } } => ({
	page: {
		url: new URL('http://localhost/projects'),
		route: { id: '/projects' }
	}
}));
vi.mock('$app/state', () => state);

const ROOT = parse_or_throw(DiskfileDirectoryPath, '/w/');
const FILE = parse_or_throw(DiskfilePath, '/w/a.txt');

type Reply = ApiResult<'project_open'>;

let app: Frontend;
let disk: FakeDisk;
let replies: Array<(reply: Reply) => void>;

beforeEach(async () => {
	navigation.goto.mockClear();
	state.page.url = new URL('http://localhost/projects');
	state.page.route = { id: '/projects' };
	app = new Frontend();
	disk = install_fake_disk(app, '/w/');
	await disk.load(FILE, 'a');
	replies = [];
	app.api.project_open = () => new Promise<Reply>((resolve) => replies.push(resolve));
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

const opened = (): Reply => ({
	ok: true,
	value: {
		project: create_project_info(ROOT),
		focus: ROOT,
		files: [],
		watch_status: 'full',
		refused: [],
		opened: true
	}
});

describe('path_open', () => {
	test('a file the open indexed opens in a tab, its project active, nothing navigating', async () => {
		const pending = app.intents.path_open({ path: FILE });
		await flush();
		replies[0]!(opened());
		const result = await pending;
		assert.ok(result.ok);
		assert.deepEqual(result.value, { root: ROOT, file: true });
		assert.strictEqual(app.projects.active?.root, ROOT);
		assert.strictEqual(app.diskfiles.selected_path, FILE);
		assert.strictEqual(navigation.goto.mock.calls.length, 0);
		const entry = app.recent_intents.entries.at(-1);
		assert.ok(entry);
		assert.strictEqual(entry.outcome, 'applied');
	});

	test('a directory opens no tab and stays on the page', async () => {
		const pending = app.intents.path_open({ path: ROOT });
		await flush();
		replies[0]!(opened());
		const result = await pending;
		assert.ok(result.ok);
		assert.deepEqual(result.value, { root: ROOT, file: false });
		assert.strictEqual(navigation.goto.mock.calls.length, 0);
	});

	test('a page left while the open was in flight still gets the tab — the area is on every workbench route', async () => {
		const pending = app.intents.path_open({ path: FILE });
		await flush();
		state.page.url = new URL('http://localhost/chats');
		replies[0]!(opened());
		const result = await pending;
		assert.ok(result.ok);
		assert.deepEqual(result.value, { root: ROOT, file: true });
		assert.strictEqual(app.diskfiles.selected_path, FILE);
	});

	test("a refusal is the call's error, recorded as failed with the daemon's message", async () => {
		const pending = app.intents.path_open({ path: FILE });
		await flush();
		replies[0]!({ ok: false, error: { code: -32602, message: 'not allowed' } });
		const result = await pending;
		assert.ok(!result.ok);
		assert.strictEqual(result.error.message, 'not allowed');
		const entry = app.recent_intents.entries.at(-1);
		assert.ok(entry);
		assert.strictEqual(entry.outcome, 'failed');
		assert.strictEqual(entry.error, 'not allowed');
	});
});

describe('project_activate and view_show', () => {
	test('`project_activate` finds an open project by its root', () => {
		const other = parse_or_throw(DiskfileDirectoryPath, '/x/');
		app.projects.add(create_project_info(ROOT));
		app.projects.add(create_project_info(other));
		assert.strictEqual(app.projects.active?.root, ROOT);
		assert.deepEqual(app.intents.project_activate({ root: other }), { found: true });
		assert.strictEqual(app.projects.active?.root, other);
		const none = parse_or_throw(DiskfileDirectoryPath, '/none/');
		assert.deepEqual(app.intents.project_activate({ root: none }), { found: false });
		assert.strictEqual(app.projects.active?.root, other);
	});

	test('`view_show` shows a page in a tab, going nowhere itself — the URL follows the tab', () => {
		const selected = () => app.editor.active_group.selected_tab?.address;
		app.intents.view_show({ view: 'home' });
		assert.isUndefined(selected(), 'home is the empty editor area — no tab');
		app.intents.view_show({ view: 'jobs' });
		assert.deepEqual(selected(), { kind: 'view', view: 'jobs' });
		app.intents.view_show({ view: 'home' });
		assert.deepEqual(selected(), { kind: 'view', view: 'home' }, 'beside other tabs, a home tab');
		const prompt_id = app.prompts.add().id;
		app.intents.view_show({ view: 'prompts', id: prompt_id });
		assert.deepEqual(selected(), { kind: 'view', view: 'prompts', id: prompt_id });
		app.intents.view_show({ view: 'jobs', id: prompt_id });
		assert.deepEqual(selected(), { kind: 'view', view: 'jobs' }, 'an id the view takes none of');
		assert.strictEqual(navigation.goto.mock.calls.length, 0);
	});

	test('`view_show` goes to a page outside the workbench, opening no tab', () => {
		app.intents.view_show({ view: 'about' });
		assert.isUndefined(app.editor.active_group.selected_tab);
		assert.deepEqual(
			navigation.goto.mock.calls.map((call) => call[0]),
			['/about']
		);
	});

	test('`view_show` of a page outside the workbench carries the project param', () => {
		app.projects.add(create_project_info(ROOT));
		app.intents.view_show({ view: 'about' });
		assert.deepEqual(
			navigation.goto.mock.calls.map((call) => call[0]),
			['/about?project=/w']
		);
	});

	test('`view_show` from a page outside the workbench goes to the view’s location', () => {
		state.page.route = { id: '/about' };
		app.intents.view_show({ view: 'settings' });
		assert.deepEqual(app.editor.active_group.selected_tab?.address, {
			kind: 'view',
			view: 'settings'
		});
		app.intents.view_show({ view: 'home' });
		assert.deepEqual(
			navigation.goto.mock.calls.map((call) => new URL(call[0], 'http://localhost/').href),
			['http://localhost/settings', 'http://localhost/'],
			'home’s tab, beside another, is `/` too'
		);
	});

	test('`view_show` off the workbench carries the project param', () => {
		app.projects.add(create_project_info(ROOT));
		state.page.route = { id: '/about' };
		app.intents.view_show({ view: 'settings' });
		assert.deepEqual(
			navigation.goto.mock.calls.map((call) => new URL(call[0], 'http://localhost/').href),
			['http://localhost/settings?project=/w']
		);
	});

	test('`tab_open` and `path_open` off the workbench go to the tab they opened', async () => {
		const chat = app.chats.add();
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id } });
		assert.strictEqual(navigation.goto.mock.calls.length, 0, 'the area shows on a workbench route');

		state.page.route = { id: '/about' };
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' } });
		const pending = app.intents.path_open({ path: FILE });
		await flush();
		replies[0]!(opened());
		assert.ok((await pending).ok);
		assert.deepEqual(
			navigation.goto.mock.calls.map((call) => new URL(call[0], 'http://localhost/').href),
			['http://localhost/settings', 'http://localhost/files/a.txt?project=/w']
		);
	});

	test('on a page not found, `view_show` and `tab_open` go to the tab they opened', () => {
		// no route: the error renders whole, the editor area hidden as on about
		state.page.route = { id: null };
		app.intents.view_show({ view: 'settings' });
		const chat = app.chats.add();
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id } });
		assert.deepEqual(
			navigation.goto.mock.calls.map((call) => new URL(call[0], 'http://localhost/').href),
			['http://localhost/settings', `http://localhost/chats/${chat.id}`]
		);
	});

	test('`path_open` off the workbench that lands no file stays on the page', async () => {
		state.page.route = { id: '/about' };
		const pending = app.intents.path_open({ path: ROOT });
		await flush();
		replies[0]!(opened());
		assert.ok((await pending).ok);
		assert.strictEqual(navigation.goto.mock.calls.length, 0);
	});

	test('`view_show` refuses a sidebar view — `sidebar_toggle` shows those', () => {
		assert.throws(() => app.intents.view_show({ view: 'files' } as never));
	});
});

describe('tab_close_resolve', () => {
	const ask = (): void => {
		app.intents.tab_open({ tab: { kind: 'file', path: FILE }, permanent: true });
		const diskfile = seed_diskfile(app, FILE);
		assert.ok(diskfile);
		app.diskfiles.get_editor_state(diskfile).current_content = 'draft';
		assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: FILE } }), {
			result: 'asking'
		});
	};

	test('`cancel` keeps the tab, `discard` drops the draft and closes it', async () => {
		ask();
		const kept = await app.intents.tab_close_resolve({
			tab: { kind: 'file', path: FILE },
			choice: 'cancel'
		});
		assert.ok(kept.ok);
		assert.deepEqual(kept.value, { result: 'kept_open' });
		assert.ok(app.editor.active_group.by_path.has(FILE));
		assert.isNull(app.editor.pending_close_request);

		ask();
		const pending = app.intents.tab_close_resolve({
			tab: { kind: 'file', path: FILE },
			choice: 'discard'
		});
		// closed before the call's first await, so a caller can act on the new selection at once
		assert.isFalse(app.editor.active_group.by_path.has(FILE));
		const closed = await pending;
		assert.ok(closed.ok);
		assert.deepEqual(closed.value, { result: 'closed' });
		assert.isFalse(app.diskfiles.drafts.has(FILE));
	});

	test('`keep` closes the tab keeping the draft', async () => {
		ask();
		const result = await app.intents.tab_close_resolve({
			tab: { kind: 'file', path: FILE },
			choice: 'keep'
		});
		assert.ok(result.ok);
		assert.deepEqual(result.value, { result: 'closed' });
		assert.isFalse(app.editor.active_group.by_path.has(FILE));
		assert.isTrue(app.diskfiles.drafts.has(FILE));
	});

	test('a save that conflicts is a `conflict` error, the tab kept', async () => {
		ask();
		disk.files.set(FILE, 'theirs');
		const result = await app.intents.tab_close_resolve({
			tab: { kind: 'file', path: FILE },
			choice: 'save'
		});
		assert.ok(!result.ok);
		assert.strictEqual(result.error.code, JSONRPC_ERROR_CODES.conflict);
		assert.deepEqual(result.error.data, { reason: 'disk_changed' });
		assert.ok(app.editor.active_group.by_path.has(FILE));
	});

	test('`save` writes the draft and closes', async () => {
		ask();
		const result = await app.intents.tab_close_resolve({
			tab: { kind: 'file', path: FILE },
			choice: 'save'
		});
		assert.ok(result.ok);
		assert.deepEqual(result.value, { result: 'closed' });
		assert.strictEqual(disk.files.get(FILE), 'draft');
	});

	/** Answers the asked close with `save`, the write held until `land` is called. */
	const save_held = async () => {
		let land!: () => void;
		app.diskfiles.update = (_path, content) =>
			new Promise((resolve) => (land = () => resolve(update_ok(content))));
		const { active_group: group } = app.editor;
		const pending = app.intents.tab_close_resolve({
			tab: { kind: 'file', path: FILE },
			group: group.id,
			choice: 'save'
		});
		await flush();
		return { group, pending, land };
	};

	test('a preview tab reused while the save is in flight keeps what it shows now', async () => {
		const diskfile = seed_diskfile(app, FILE);
		assert.ok(diskfile);
		app.diskfiles.get_editor_state(diskfile).current_content = 'draft';
		app.intents.tab_open({ tab: { kind: 'file', path: FILE } });
		app.intents.tab_close({ tab: { kind: 'file', path: FILE } });
		const { group, pending, land } = await save_held();
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' } });
		assert.isFalse(group.by_path.has(FILE), 'the preview tab was reused');
		land();
		const result = await pending;
		assert.ok(result.ok);
		assert.deepEqual(result.value, { result: 'closed' });
		assert.deepEqual(
			group.ordered_tabs.map((tab) => tab.address),
			[{ kind: 'view', view: 'settings' }]
		);
	});

	test('a tab moved to another group while the save is in flight is `kept_open`', async () => {
		ask();
		const from = app.editor.active_group;
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' }, permanent: true });
		const { group: to } = app.intents.group_split();
		assert.ok(to);
		app.intents.group_focus({ group: from.id });
		const { pending, land } = await save_held();
		app.intents.tab_move({
			tab: { kind: 'file', path: FILE },
			group: from.id,
			to_group: to,
			before: null
		});
		land();
		const result = await pending;
		assert.ok(result.ok);
		assert.deepEqual(result.value, { result: 'kept_open' });
		assert.isTrue(app.editor.to_group(to)?.by_path.has(FILE));
	});

	test('a preview tab reused drops its question, even once it shows the file again', () => {
		const diskfile = seed_diskfile(app, FILE);
		assert.ok(diskfile);
		app.diskfiles.get_editor_state(diskfile).current_content = 'draft';
		app.intents.tab_open({ tab: { kind: 'file', path: FILE } });
		app.intents.tab_close({ tab: { kind: 'file', path: FILE } });
		assert.ok(app.editor.pending_close_request);
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' } });
		app.intents.tab_open({ tab: { kind: 'file', path: FILE } });
		assert.isTrue(app.editor.active_group.by_path.has(FILE));
		assert.isTrue(app.editor.pending_close_request === null, 'nothing is asked');
	});

	test('a tab with no close asked about is `not_asked`', async () => {
		app.intents.tab_open({ tab: { kind: 'file', path: FILE }, permanent: true });
		const result = await app.intents.tab_close_resolve({
			tab: { kind: 'file', path: FILE },
			choice: 'discard'
		});
		assert.ok(result.ok);
		assert.deepEqual(result.value, { result: 'not_asked' });
		assert.ok(app.editor.active_group.by_path.has(FILE));
	});
});
