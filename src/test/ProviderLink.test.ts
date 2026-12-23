// @vitest-environment jsdom

import { test, assert, afterEach, beforeEach } from 'vitest';

import { Frontend } from '#lib/frontend.svelte.ts';
import { Provider } from '#lib/provider.svelte.ts';
import ProviderLink from '#lib/ProviderLink.svelte';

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

test('a class passed in joins its own', () => {
	const provider = new Provider({
		app,
		json: {
			name: 'claude',
			title: 'Claude',
			url: 'https://claude.test/docs',
			homepage: 'https://claude.test/',
			company: 'Anthropic',
			api_key_url: null
		}
	});
	const { target } = mount_in_app(app, cleanups, ProviderLink, {
		provider,
		class: 'font_size_lg'
	});
	const a = target.querySelector('a');
	assert.ok(a);
	assert.deepEqual(Array.from(a.classList), ['selected-plain', 'font_size_lg']);
});
