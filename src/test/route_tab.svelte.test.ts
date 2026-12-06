// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath } from '#lib/diskfile_types.ts';
import ModelPage from '#routes/models/[slug]/+page.svelte';
import HomePage from '#routes/+page.svelte';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';

/** A route's tab (`open_route_tab`): what a link or a load opens in the editor area. */

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/') } }));

let app: Frontend;
let target: HTMLElement;
let mounted: Array<ReturnType<typeof mount>>;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.session_status = 'success';
	target = document.createElement('div');
	document.body.append(target);
	mounted = [];
});
afterEach(() => {
	for (const m of mounted) void unmount(m);
	target.remove();
	app.dispose();
	vi.restoreAllMocks();
});

const render = (component: any, props: Record<string, unknown> = {}): void => {
	mounted.push(mount(FrontendContextHarness, { target, props: { app, component, props } }));
	flushSync();
};

const selected = (): unknown => app.editor.active_group.selected_tab?.address;
const tab_opens = (): number =>
	app.recent_intents.entries.filter((e) => e.method === 'tab_open').length;

describe('a route opening its tab', () => {
	test('waits for the session, then opens its tab as a preview', () => {
		app.session_status = 'pending';
		render(ModelPage, { params: { slug: 'm' } });
		assert.strictEqual(tab_opens(), 0, 'the workspace comes with the session');
		app.session_status = 'success';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'models', id: 'm' });
		assert.strictEqual(
			app.editor.active_group.preview_tab?.id,
			app.editor.active_group.selected_tab?.id
		);
	});

	test('a session reloading after a reconnect leaves the selection where the user put it', () => {
		render(ModelPage, { params: { slug: 'm' } });
		app.intents.tab_open({ tab: { kind: 'view', view: 'jobs' }, permanent: true });
		app.session_status = 'pending';
		flushSync();
		app.session_status = 'success';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'jobs' });
	});

	test('a new param opens its tab; one already selected records nothing', () => {
		const params = $state({ slug: 'a' });
		app.intents.tab_open({ tab: { kind: 'view', view: 'models', id: 'a' }, permanent: true });
		render(ModelPage, { params });
		assert.strictEqual(tab_opens(), 1, 'selected already');
		params.slug = 'b';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'models', id: 'b' });
		assert.strictEqual(tab_opens(), 2);
	});
});

describe('the wait', () => {
	test('a project the URL names is applied first, so the tab lands in its workspace', () => {
		app.projects.url_project_settled = false;
		render(ModelPage, { params: { slug: 'm' } });
		assert.strictEqual(tab_opens(), 0, 'waits for `?project=`');
		app.projects.url_project_settled = true;
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'models', id: 'm' });
	});

	test('a session failing, then loaded, opens the tab again in the workspace it brings', () => {
		app.session_status = 'failure';
		render(ModelPage, { params: { slug: 'm' } });
		const unscoped = app.editor.active_group;
		assert.deepEqual(selected(), { kind: 'view', view: 'models', id: 'm' });
		const root = parse_or_throw(DiskfileDirectoryPath, '/w/');
		app.projects.add({
			root,
			name: 'w',
			opened_at: '2026-12-05T00:00:00.000Z',
			kind: 'plain_dir',
			registry_path: null,
			fallback: null,
			entries: [],
			focused: [root],
			ignored: {},
			rev: 1
		});
		assert.notStrictEqual(app.editor.active_group, unscoped, 'the project’s workspace shown');
		app.session_status = 'success';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'models', id: 'm' });
		app.session_status = 'pending';
		flushSync();
		app.session_status = 'success';
		flushSync();
		assert.strictEqual(tab_opens(), 2, 'a reconnect after that opens nothing');
	});

	test('a session loaded in the same workspace leaves a selection made meanwhile', () => {
		app.session_status = 'failure';
		render(ModelPage, { params: { slug: 'm' } });
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' }, permanent: true });
		app.session_status = 'success';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'settings' });
	});

	test('after a same-workspace upgrade, a new param still opens its tab', () => {
		const params = $state({ slug: 'a' });
		app.session_status = 'failure';
		render(ModelPage, { params });
		app.session_status = 'success';
		flushSync();
		params.slug = 'b';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'models', id: 'b' });
	});

	test('a failed session settles it — the page that says why still shows', () => {
		app.session_status = 'failure';
		app.projects.url_project_settled = false;
		render(ModelPage, { params: { slug: 'm' } });
		assert.deepEqual(selected(), { kind: 'view', view: 'models', id: 'm' });
	});
});

describe('home', () => {
	test('opens nothing in an empty area — the area shows home', () => {
		render(HomePage);
		assert.strictEqual(app.editor.active_group.ordered_tabs.length, 0);
	});

	test('a session reloading after a tab opened at `/` opens no home tab over it', () => {
		render(HomePage);
		app.intents.tab_open({ tab: { kind: 'view', view: 'jobs' } });
		app.session_status = 'pending';
		flushSync();
		app.session_status = 'success';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'jobs' });
		assert.strictEqual(app.editor.active_group.ordered_tabs.length, 1);
	});

	test('failed, then loaded in the same workspace, opens no home tab over a selection made meanwhile', () => {
		app.session_status = 'failure';
		render(HomePage);
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' }, permanent: true });
		app.session_status = 'success';
		flushSync();
		assert.deepEqual(selected(), { kind: 'view', view: 'settings' });
		assert.strictEqual(app.editor.active_group.ordered_tabs.length, 1);
	});

	test('beside other tabs, opens a home tab', () => {
		app.intents.tab_open({ tab: { kind: 'view', view: 'jobs' }, permanent: true });
		render(HomePage);
		assert.deepEqual(selected(), { kind: 'view', view: 'home' });
	});
});
