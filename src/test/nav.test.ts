// @vitest-environment jsdom

import { describe, test, assert, beforeEach, vi } from 'vitest';

import { Frontend } from '#lib/frontend.svelte.ts';
import { create_view_link_onclick } from '#lib/nav.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/jobs') } }));

let app: Frontend;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
});

const click = (init: MouseEventInit = {}): MouseEvent => {
	const event = new MouseEvent('click', { cancelable: true, button: 0, ...init });
	create_view_link_onclick(app, 'jobs')(event);
	return event;
};

describe('create_view_link_onclick', () => {
	test('a plain click shows the view — its tab, though the URL names it already', () => {
		const event = click();
		assert.isTrue(event.defaultPrevented);
		assert.deepEqual(app.editor.active_group.selected_tab?.address, { kind: 'view', view: 'jobs' });
	});

	test('a modified or other-button click, or one taken already, is the browser’s', () => {
		for (const init of [
			{ ctrlKey: true },
			{ metaKey: true },
			{ shiftKey: true },
			{ altKey: true },
			{ button: 1 }
		]) {
			assert.isFalse(click(init).defaultPrevented, JSON.stringify(init));
		}
		const taken = new MouseEvent('click', { cancelable: true, button: 0 });
		taken.preventDefault();
		create_view_link_onclick(app, 'jobs')(taken);
		assert.strictEqual(app.recent_intents.entries.length, 0);
	});
});
