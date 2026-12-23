// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';

import CapabilityWebsocket from '#lib/CapabilityWebsocket.svelte';
import { WEBSOCKET_URL } from '#lib/constants.ts';
import { Frontend } from '#lib/frontend.svelte.ts';

import { mount_in_app } from './mount_test_helpers.ts';

let app: Frontend;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	app = new Frontend();
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
});

describe('CapabilityWebsocket', () => {
	for (const url of ['ws://localhost:1234/ws', '']) {
		test(`the url's reset and its undo go back and forth from ${JSON.stringify(url)}`, () => {
			app.socket.url_input = url;
			const { target } = mount_in_app(app, cleanups, CapabilityWebsocket);
			const find_button = (): HTMLButtonElement => {
				const button = target.querySelector<HTMLButtonElement>('input[type="text"] + button');
				assert.ok(button);
				return button;
			};

			find_button().click();
			flushSync();
			assert.strictEqual(app.socket.url_input, WEBSOCKET_URL);

			find_button().click();
			flushSync();
			assert.strictEqual(app.socket.url_input, url);
			assert.strictEqual(find_button().title, 'reset url to default');
		});
	}
});
