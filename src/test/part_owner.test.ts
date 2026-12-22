// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync, type Component } from 'svelte';

import PartView from '#lib/PartView.svelte';
import TurnView from '#lib/TurnView.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import { Part } from '#lib/part.svelte.ts';
import { Thread } from '#lib/thread.svelte.ts';
import { DiskfilePath } from '#lib/diskfile_types.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { stub_element_animate, mount_in_app } from './mount_test_helpers.ts';

let app: Frontend;
const cleanups: Array<() => void> = [];
let restore_animate: () => void;

beforeEach(() => {
	restore_animate = stub_element_animate();
	app = monkeypatch_zzz_for_tests(new Frontend());
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	restore_animate();
});

const render = (component: Component<any>, props: Record<string, unknown>): HTMLElement =>
	mount_in_app(app, cleanups, component, props).target;

const find_remove_button = (target: HTMLElement): HTMLButtonElement | null =>
	target.querySelector('button[title^="remove part"]');

/** Clicks the remove button, then the confirm button its popover opens. */
const remove_part = (target: HTMLElement): void => {
	const trigger = find_remove_button(target);
	assert.ok(trigger);
	const before = new Set(target.querySelectorAll('button'));
	trigger.click();
	flushSync();
	const confirm = Array.from(target.querySelectorAll('button')).find((b) => !before.has(b));
	assert.ok(confirm, 'the popover opens a confirm button');
	confirm.click();
	flushSync();
};

describe('part remove controls', () => {
	test('remove a prompt part through its prompt, not the selected one', () => {
		const prompt = app.prompts.add();
		const part = prompt.add_part(Part.create(app, { type: 'text', content: 'x' }));
		const other = app.prompts.add();
		app.prompts.show(other.id);

		const target = render(PartView, { part, owner: prompt });
		remove_part(target);

		assert.strictEqual(prompt.parts.length, 0);
	});

	test('remove a turn part from the turn and from `app.parts`', () => {
		const thread = app.threads.add_thread(new Thread({ app, json: { model_name: 'm' } }));
		const turn = thread.add_user_turn('hello');
		const [part_id] = turn.part_ids;

		const target = render(TurnView, { turn });
		remove_part(target);

		assert.deepEqual(turn.part_ids, []);
		assert.ok(!app.parts.items.has(part_id!));
	});

	test('no remove control without an owner', () => {
		const part = app.parts.add({ type: 'text', content: 'x' });
		const target = render(PartView, { part });
		assert.strictEqual(find_remove_button(target), null);
	});
});

describe('part remove label', () => {
	test('an unnamed part has no empty quoted name', () => {
		const prompt = app.prompts.add();
		const part = prompt.add_part(Part.create(app, { type: 'text', content: 'x' }));

		const target = render(PartView, { part, owner: prompt });

		assert.strictEqual(find_remove_button(target)?.title, 'remove part');
	});

	test('a named part is labeled by its name', () => {
		const prompt = app.prompts.add();
		const part = prompt.add_part(Part.create(app, { type: 'text', content: 'x', name: 'intro' }));

		const target = render(PartView, { part, owner: prompt });

		assert.strictEqual(find_remove_button(target)?.title, 'remove part "intro"');
	});

	test('an unnamed file part is labeled by its path', () => {
		const prompt = app.prompts.add();
		const part = prompt.add_part(
			Part.create(app, { type: 'diskfile', path: parse_or_throw(DiskfilePath, '/ws/a.txt') })
		);

		const target = render(PartView, { part, owner: prompt });

		assert.strictEqual(find_remove_button(target)?.title, 'remove part "/ws/a.txt"');
	});
});
