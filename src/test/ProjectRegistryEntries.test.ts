// @vitest-environment jsdom

import { test, assert, afterEach } from 'vitest';
import { allow_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import { flushSync } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import ProjectRegistryEntries from '#lib/ProjectRegistryEntries.svelte';

import { create_dev_registry_info } from './project_test_helpers.ts';
import { mount_in_app } from './mount_test_helpers.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

// the real `app.api`, whose calls write the actions state: mounting must
// start one poll, not re-run its effect on that write
test('mounting through the real api starts one quiet poll', async () => {
	allow_logged_error(
		'no transport available',
		'the test runs without a transport, so what the component sends fails'
	);
	const app = new Frontend();
	const project = app.projects.add(create_dev_registry_info([]));
	let sends = 0;
	// settles with the first poll's send, which fails for want of a transport
	let first_sent!: (result: unknown) => void;
	const first_send = new Promise<unknown>((resolve) => (first_sent = resolve));
	const peer = app.peer as unknown as { send: (...args: Array<unknown>) => unknown };
	const send = peer.send.bind(peer);
	peer.send = (...args) => {
		const polled = (args[0] as { method?: string } | undefined)?.method === 'project_status';
		if (polled) sends++;
		const result = send(...args);
		if (polled) first_sent(result);
		return result;
	};
	const actions_before = app.actions.items.size;
	mount_in_app(app, cleanups, ProjectRegistryEntries, { project, ontoggle: () => undefined });
	cleanups.push(() => app.dispose());
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timed_out = new Promise<false>((resolve) => (timer = setTimeout(resolve, 1000, false)));
	const fired = await Promise.race([first_send.then(() => true as const), timed_out]);
	clearTimeout(timer);
	assert.isTrue(fired, 'the mount starts a poll');
	flushSync();
	assert.strictEqual(sends, 1);
	assert.strictEqual(app.actions.items.size, actions_before, 'polls stay out of the actions log');
});
