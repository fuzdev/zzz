// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import Auxbar from '#lib/Auxbar.svelte';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';

/** The auxbar: empty until a view of its own, and its hide button. */

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount>;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.workspace.toggle_auxbar(true);
	target = document.createElement('div');
	document.body.append(target);
	mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: Auxbar, props: {} }
	});
	flushSync();
});
afterEach(() => {
	void unmount(mounted);
	target.remove();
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
