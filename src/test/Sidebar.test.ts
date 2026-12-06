// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import Sidebar from '#lib/Sidebar.svelte';

import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';
import {
	ResizeObserverStub,
	click,
	find_row,
	mount_explorer,
	write_diskfile
} from './diskfile_tree_test_helpers.ts';

/** The sidebar: the view the rail picked; a file the explorer opens stays put. */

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

	test('a file the explorer opens opens in a tab, and nothing navigates', () => {
		write_diskfile(app, '/w/a.md');
		const target = render();
		click(find_row(target, 'a.md'));
		assert.deepEqual(methods(), ['tab_open']);
		assert.strictEqual(goto.mock.calls.length, 0);
	});
});
