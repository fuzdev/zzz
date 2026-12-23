// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import SocketMessageQueue from '#lib/SocketMessageQueue.svelte';

import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';
import { find_button, mount_in_app, stub_element_animate } from './mount_test_helpers.ts';
import { to_visible_text } from './test_helpers.ts';

/** The socket's queued or failed messages, selected for a bulk retry or removal. */

let app: Frontend;
let restore_animate: () => void;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	restore_animate = stub_element_animate();
	app = new Frontend();
	app.socket.auto_reconnect = false;
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
	restore_animate();
	vi.unstubAllGlobals();
});

const queue_message = (id: number): void => {
	app.socket.send({ jsonrpc: '2.0', id, method: 'ping' });
	flushSync();
};

const checkboxes = (target: HTMLElement): Array<HTMLInputElement> =>
	Array.from(target.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));

describe('SocketMessageQueue selection', () => {
	test('a selected message that leaves the queue is no longer counted', () => {
		queue_message(1);
		queue_message(2);
		const { target } = mount_in_app(app, cleanups, SocketMessageQueue, {
			socket: app.socket,
			type: 'queued'
		});
		find_button(target, 'select all').click();
		flushSync();
		assert.include(to_visible_text(target), '2 selected');

		// as a retry that sends them does
		app.socket.message_queue = [];
		flushSync();
		assert.notInclude(to_visible_text(target), 'selected');

		queue_message(3);
		queue_message(4);
		assert.deepEqual(
			checkboxes(target).map((c) => c.checked),
			[false, false]
		);
		find_button(target, 'select all').click();
		flushSync();
		assert.deepEqual(
			checkboxes(target).map((c) => c.checked),
			[true, true]
		);
		assert.include(to_visible_text(target), '2 selected');
	});
});
