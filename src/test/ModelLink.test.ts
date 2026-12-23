// @vitest-environment jsdom

import { test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import { Model } from '#lib/model.svelte.ts';
import ModelLink from '#lib/ModelLink.svelte';

import { fake_page } from './fake_app_state.svelte.ts';
import { mount_in_app } from './mount_test_helpers.ts';

/** A model's link: its href and highlight are the location `LocationSync` writes. */

vi.mock('$app/state', async () => {
	const { fake_page, fake_navigating } = await import('./fake_app_state.svelte.ts');
	return { page: fake_page, navigating: fake_navigating };
});

let app: Frontend;
let target: HTMLElement;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	app = new Frontend();
});

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
	fake_page.url = new URL('http://localhost/');
});

const mount_link = (name: string, props: Record<string, unknown> = {}): HTMLAnchorElement => {
	const model = new Model({ app, json: { name, provider_name: 'claude' } });
	target = mount_in_app(app, cleanups, ModelLink, { ...props, model }).target;
	const a = target.querySelector('a');
	assert.ok(a);
	return a;
};

test('a name with reserved characters links to its encoded location, highlighted there', () => {
	const a = mount_link('org/model:tag@v1+x,y');
	const path = '/models/org%2Fmodel%3Atag%40v1%2Bx%2Cy';
	assert.strictEqual(a.getAttribute('href'), path);
	assert.isFalse(a.classList.contains('selected'));
	// the URL the location writer names this model by
	fake_page.url = new URL(`http://localhost${path}`);
	flushSync();
	assert.isTrue(a.classList.contains('selected'));
});

test('a class passed in joins its own, `selected` included', () => {
	const a = mount_link('m', { class: 'row' });
	assert.deepEqual(Array.from(a.classList), ['selected-plain', 'row']);
	fake_page.url = new URL('http://localhost/models/m');
	flushSync();
	assert.deepEqual(Array.from(a.classList), ['selected-plain', 'row', 'selected']);
});

test('another model at the URL leaves it unhighlighted', () => {
	const a = mount_link('model:a');
	fake_page.url = new URL('http://localhost/models/model%3Ab');
	flushSync();
	assert.isFalse(a.classList.contains('selected'));
});

test('its href carries the window’s project, its highlight the path alone', () => {
	const a = mount_link('m');
	assert.strictEqual(a.getAttribute('href'), '/models/m');
	app.projects.add({ root: '/w/' });
	flushSync();
	assert.strictEqual(a.getAttribute('href'), '/models/m?project=/w');
	fake_page.url = new URL('http://localhost/models/m?project=/w');
	flushSync();
	assert.isTrue(a.classList.contains('selected'));
});

test('a plain click opens its tab through `tab_open`, a modified one is the browser’s', () => {
	const a = mount_link('m');
	const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
	let prevented_by_link = false;
	// jsdom has no navigation: keep it from trying, noting whether the link prevented it first
	target.addEventListener('click', (e) => {
		prevented_by_link = e.defaultPrevented;
		e.preventDefault();
	});
	a.dispatchEvent(modified);
	assert.isFalse(prevented_by_link);
	assert.strictEqual(app.recent_intents.entries.length, 0);
	const plain = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
	a.dispatchEvent(plain);
	assert.isTrue(prevented_by_link);
	assert.deepEqual(
		app.recent_intents.entries.map((entry) => [entry.method, entry.input]),
		[['tab_open', { tab: { kind: 'view', view: 'models', id: 'm' } }]]
	);
	assert.deepEqual(app.editor.active_group.selected_tab?.address, {
		kind: 'view',
		view: 'models',
		id: 'm'
	});
});
