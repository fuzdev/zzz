// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync } from 'svelte';

import type { Chat } from '#lib/chat.svelte.ts';
import { Frontend } from '#lib/frontend.svelte.ts';
import ThreadListitem from '#lib/ThreadListitem.svelte';

import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';
import { mount_in_app } from './mount_test_helpers.ts';

/** A chat's thread in its list, a button that selects it in the simple view. */

let app: Frontend;
let chat: Chat;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	app = new Frontend();
	app.models.add({ name: 'test-model', provider_name: 'claude' });
	const model = app.models.find_by_name('test-model');
	assert.ok(model);
	chat = app.chats.add({ view_mode: 'simple' });
	chat.add_thread(model);
	chat.add_thread(model);
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
	vi.unstubAllGlobals();
});

const press = (el: Element, key: string): KeyboardEvent => {
	const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
	el.dispatchEvent(event);
	flushSync();
	return event;
};

describe('ThreadListitem keyboard', () => {
	const render_second = (): HTMLElement => {
		const { target } = mount_in_app(app, cleanups, ThreadListitem, {
			thread: chat.threads[1],
			chat
		});
		const row = target.querySelector<HTMLElement>('[role="button"]');
		assert.ok(row);
		return row;
	};

	test('Space and Enter select it, as a button', () => {
		const row = render_second();
		for (const key of [' ', 'Enter']) {
			chat.select_thread(chat.threads[0]!.id);
			const event = press(row, key);
			assert.strictEqual(chat.selected_thread_id, chat.threads[1]!.id, JSON.stringify(key));
			// or Space also scrolls
			assert.isTrue(event.defaultPrevented, JSON.stringify(key));
		}
	});

	test("a nested control keeps its keys, and other keys aren't the row's", () => {
		const row = render_second();
		chat.select_thread(chat.threads[0]!.id);
		const toggle = row.querySelector('input[type="checkbox"]');
		assert.ok(toggle);
		assert.isFalse(press(toggle, ' ').defaultPrevented);
		assert.isFalse(press(row, 'a').defaultPrevented);
		assert.strictEqual(chat.selected_thread_id, chat.threads[0]!.id);
	});
});
