// @vitest-environment jsdom

import { test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import ProjectList from '#lib/ProjectList.svelte';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';

/** The project list's link to the projects page: `view_show`, then its `onpick`. */

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/files'), route: { id: '/files' } }
}));

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount> | null = null;
let picks: number;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	target = document.createElement('div');
	document.body.append(target);
	picks = 0;
	mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: ProjectList, props: { onpick: () => picks++ } }
	});
	flushSync();
});

afterEach(() => {
	if (mounted) void unmount(mounted);
	mounted = null;
	target.remove();
	app.dispose();
});

const link = (): HTMLAnchorElement =>
	target.querySelector<HTMLAnchorElement>('a[href="/projects"]')!;

test('a plain click shows the projects tab through `view_show`, then picks', () => {
	const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
	link().dispatchEvent(event);
	assert.ok(event.defaultPrevented);
	assert.deepEqual(
		app.recent_intents.entries.map((entry) => [entry.method, entry.input]),
		[['view_show', { view: 'projects' }]]
	);
	assert.strictEqual(picks, 1);
});

test('a modified click is the browser’s, and still picks', () => {
	const event = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
	// jsdom has no navigation: keep it from trying
	target.addEventListener('click', (e) => e.preventDefault());
	link().dispatchEvent(event);
	assert.strictEqual(app.recent_intents.entries.length, 0);
	assert.strictEqual(picks, 1);
});
