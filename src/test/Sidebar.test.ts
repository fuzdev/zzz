// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import Sidebar from '#lib/Sidebar.svelte';
import { to_view_url } from '#lib/views.ts';

import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';
import {
	ResizeObserverStub,
	click,
	find_row,
	mount_explorer,
	press,
	row_texts,
	tree_el,
	write_diskfile
} from './diskfile_tree_test_helpers.ts';

/**
 * The sidebar: the view the rail picked, and — until the editor area is in
 * every page — the files page shown for a file the explorer opens elsewhere.
 */

const { goto, page } = vi.hoisted(() => ({
	goto: vi.fn((_path: string) => Promise.resolve()),
	page: { url: new URL('http://localhost/chats') }
}));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/state', () => ({ page, navigating: { complete: null } }));

let app: Frontend;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.zzz_dir = '/w/';
	// a backend with a filesystem, so the explorer shows
	app.capabilities.backend = {
		name: 'backend',
		data: null,
		status: 'success',
		message_id: null,
		error_message: null,
		updated: 1
	};
	page.url = new URL('http://localhost/chats');
	goto.mockClear();
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const render = (): HTMLElement => mount_explorer(app, cleanups, Sidebar).target;

/** Waits out the task the sidebar checks an event's opens in. */
const next_task = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const methods = (): Array<string> => app.recent_intents.entries.map((entry) => entry.method);

describe('the sidebar', () => {
	test('shows the view the workspace names', () => {
		write_diskfile(app, '/w/a.md');
		const target = render();
		assert.ok(target.querySelector('[role="tree"]'), 'the explorer');
		app.intents.sidebar_toggle({ view: 'chats' });
		flushSync();
		assert.isNull(target.querySelector('[role="tree"]'));
		assert.include(to_visible_text(target), 'new chat');
	});

	test('a file the explorer opens off the files page shows the files page', async () => {
		write_diskfile(app, '/w/a.md');
		const target = render();
		click(find_row(target, 'a.md'));
		await next_task();
		assert.deepEqual(methods(), ['tab_open', 'view_show']);
		assert.deepEqual(app.recent_intents.entries.at(-1)?.input, { view: 'files' });
		assert.deepEqual(
			goto.mock.calls.map(([path]) => path),
			[to_view_url('files')]
		);
	});

	test('on the files page, or for a click that opens nothing, it stays put', async () => {
		write_diskfile(app, '/w/a.md');
		const target = render();
		// collapsing the root and expanding it again opens nothing
		click(find_row(target, '/w/'));
		click(find_row(target, '/w/'));
		await next_task();
		assert.notInclude(methods(), 'view_show', 'a folder row opens no tab');

		page.url = new URL(`http://localhost${to_view_url('files')}`);
		click(find_row(target, 'a.md'));
		await next_task();
		assert.deepEqual(methods(), ['tab_open']);
		assert.strictEqual(goto.mock.calls.length, 0);
	});

	test('an open before the event counts for nothing, and Enter opens as a click does', async () => {
		write_diskfile(app, '/w/a.md');
		const target = render();
		click(find_row(target, 'a.md'));
		await next_task();
		// a folder row opens nothing, though a file opened before
		click(find_row(target, '/w/'));
		click(find_row(target, '/w/'));
		await next_task();
		assert.deepEqual(methods(), ['tab_open', 'view_show']);

		tree_el(target).focus();
		const { tree } = app.diskfiles.explorer;
		tree.active_key = tree.rows[row_texts(target).indexOf('a.md')]!.key;
		flushSync();
		press(target, 'Enter');
		await next_task();
		assert.deepEqual(methods(), ['tab_open', 'view_show', 'tab_open', 'view_show']);
	});
});
