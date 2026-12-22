// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import Auxbar from '#lib/Auxbar.svelte';

import { to_visible_text } from './test_helpers.ts';
import { mount_in_app } from './mount_test_helpers.ts';

/** The auxbar: empty until a view of its own, and its hide button. */

let app: Frontend;
let target: HTMLElement;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	app = new Frontend();
	app.workspace.toggle_auxbar(true);
	target = mount_in_app(app, cleanups, Auxbar).target;
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
});

describe('the auxbar', () => {
	test("says nothing is there yet — the projects are the sidebar's", () => {
		assert.include(to_visible_text(target), 'nothing here yet');
		assert.isNull(target.querySelector('li'), 'no project list');
	});

	test('its hide button hides it through the intent', () => {
		const hide = target.querySelector<HTMLButtonElement>('button[aria-label="hide the auxbar"]');
		assert.ok(hide);
		assert.include(hide.title, '[~]');
		hide.click();
		flushSync();
		assert.isFalse(app.workspace.panes.auxbar.show);
		assert.deepEqual(
			app.recent_intents.entries.map((entry) => [entry.method, entry.input]),
			[['auxbar_toggle', { show: false }]]
		);
	});
});
