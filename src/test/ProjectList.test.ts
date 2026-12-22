// @vitest-environment jsdom

import { test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import ProjectList from '#lib/ProjectList.svelte';

import { to_visible_text } from './test_helpers.ts';
import { create_project_info } from './project_test_helpers.ts';
import { mount_in_app } from './mount_test_helpers.ts';

/**
 * The project list — the status bar's switcher: the open projects, which
 * switch the active one, and its link to the sidebar's projects view
 * (`sidebar_toggle`), then its `onpick`.
 */

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/files'), route: { id: '/files' } }
}));

let app: Frontend;
let target: HTMLElement;
const cleanups: Array<() => void> = [];
let picks: number;

beforeEach(() => {
	app = new Frontend();
	picks = 0;
	target = mount_in_app(app, cleanups, ProjectList, { onpick: () => picks++ }).target;
});

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
});

const link = (): HTMLAnchorElement =>
	target.querySelector<HTMLAnchorElement>('a[href="/projects"]')!;

test("a plain click shows the sidebar's projects view through `sidebar_toggle`, then picks", () => {
	const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
	link().dispatchEvent(event);
	assert.ok(event.defaultPrevented);
	assert.deepEqual(
		app.recent_intents.entries.map((entry) => [entry.method, entry.input]),
		[['sidebar_toggle', { show: true, view: 'projects' }]]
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

const project_buttons = (): Array<HTMLButtonElement> =>
	Array.from(target.querySelectorAll<HTMLButtonElement>('li button'));

test('says so when no project is open', () => {
	assert.include(to_visible_text(target), 'no projects open');
});

test('lists the open projects and switches the active one', () => {
	const a = app.projects.add(create_project_info('/w/a/'));
	const b = app.projects.add(create_project_info('/w/b/'));
	app.projects.activate(a.id);
	flushSync();

	const buttons = project_buttons();
	assert.deepEqual(
		buttons.map((button) => to_visible_text(button)),
		['a /w/a', 'b /w/b']
	);
	assert.deepEqual(
		buttons.map((button) => button.classList.contains('selected')),
		[true, false]
	);
	assert.deepEqual(
		buttons.map((button) => button.getAttribute('aria-pressed')),
		['true', 'false']
	);

	buttons[1]!.click();
	flushSync();
	assert.strictEqual(app.projects.active_id, b.id);
	assert.deepEqual(
		project_buttons().map((button) => button.getAttribute('aria-pressed')),
		['false', 'true']
	);
	assert.deepEqual(
		app.recent_intents.entries.map((entry) => [entry.method, entry.input]),
		[['project_activate', { root: '/w/b/' }]]
	);
	assert.strictEqual(picks, 1);
});

test('marks a project whose watches are degraded', () => {
	const a = app.projects.add(create_project_info('/w/a/'));
	a.watch_status = 'degraded';
	flushSync();
	assert.strictEqual(to_visible_text(project_buttons()[0]!), 'a /w/a polled');
});
