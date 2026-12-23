// @vitest-environment jsdom

import { wait } from '@fuzdev/fuz_util/async.ts';
import { test, assert, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import EditableText from '#lib/EditableText.svelte';

import { settle } from './mount_test_helpers.ts';
import { create_reactive_props } from './reactive_test_helpers.svelte.ts';

const cleanups: Array<() => void> = [];

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Mounts it holding `old`, opens its input, and types `text`. */
const start_edit = async (
	text = 'new'
): Promise<{ target: HTMLElement; input: HTMLInputElement }> => {
	const target = document.createElement('div');
	document.body.append(target);
	const mounted = mount(EditableText, { target, props: { value: 'old' } });
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
	});
	flushSync();
	target.querySelector<HTMLElement>('[role="button"]')!.click();
	await settle();
	const input = target.querySelector('input')!;
	input.focus();
	input.value = text;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	return { target, input };
};

test('leaving the input saves and lets the focus go where the user moved it', async () => {
	const { target } = await start_edit();
	const other = document.createElement('input');
	document.body.append(other);
	cleanups.push(() => other.remove());

	other.focus();
	await wait();
	flushSync();

	assert.strictEqual(target.textContent.trim(), 'new');
	assert.strictEqual(document.activeElement, other);
});

test('leaving the input for nothing returns the focus to the text', async () => {
	const { target, input } = await start_edit();

	input.blur();
	await wait();
	flushSync();

	assert.strictEqual(target.textContent.trim(), 'new');
	assert.strictEqual(document.activeElement, target.querySelector('[role="button"]'));
});

test('Enter saves and returns the focus to the text', async () => {
	const { target, input } = await start_edit();

	input.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
	);
	await settle();

	assert.strictEqual(target.textContent.trim(), 'new');
	assert.strictEqual(document.activeElement, target.querySelector('[role="button"]'));
});

test('Enter on blank text keeps the old text and returns the focus to it', async () => {
	const { target, input } = await start_edit('  ');

	input.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
	);
	await settle();

	assert.strictEqual(target.textContent.trim(), 'old');
	assert.strictEqual(document.activeElement, target.querySelector('[role="button"]'));
});

test('a key an input method holds ends nothing', async () => {
	const { target, input } = await start_edit('n');

	for (const init of [
		{ key: 'Enter', isComposing: true },
		{ key: 'Escape', isComposing: true },
		{ key: 'Process' },
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		{ key: 'Enter', keyCode: 229 }
	] as Array<KeyboardEventInit>) {
		const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
		input.dispatchEvent(event);
		await settle();
		assert.isFalse(event.defaultPrevented, JSON.stringify(init));
		assert.strictEqual(target.querySelector('input'), input, JSON.stringify(init));
	}
});

test('`save` with no edit under way keeps a value set since the last edit', async () => {
	const target = document.createElement('div');
	document.body.append(target);
	const props = create_reactive_props({ value: 'old' });
	const mounted = mount(EditableText, { target, props });
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
	});
	flushSync();
	await mounted.edit();
	const input = target.querySelector('input')!;
	input.value = 'edited';
	input.dispatchEvent(new Event('input', { bubbles: true }));
	await mounted.save();
	assert.strictEqual(target.textContent.trim(), 'edited');

	props.value = 'newer';
	flushSync();
	await mounted.save();
	flushSync();

	assert.strictEqual(target.textContent.trim(), 'newer');
});

test.each([
	['Enter', 'nothing', 'new chat', 'new chat'],
	['blur', 'nothing', 'new chat', 'new chat'],
	['Enter', 'nothing in padded text', ' new chat ', ' new chat '],
	['Enter', 'only whitespace', 'new chat', 'new chat '],
	['blur', 'only whitespace', 'new chat', 'new chat ']
])(
	'leaving by %s with %s typed keeps a value set meanwhile',
	async (leave, _typed, initial, text) => {
		const target = document.createElement('div');
		document.body.append(target);
		const props = create_reactive_props({ value: initial });
		const mounted = mount(EditableText, { target, props });
		cleanups.push(() => {
			void unmount(mounted);
			target.remove();
		});
		flushSync();
		await mounted.edit();
		const input = target.querySelector('input')!;
		input.focus();
		input.value = text;
		input.dispatchEvent(new Event('input', { bubbles: true }));

		props.value = 'autonamed';
		flushSync();
		if (leave === 'blur') {
			input.blur();
			await wait();
		} else {
			input.dispatchEvent(
				new KeyboardEvent('keydown', { key: leave, bubbles: true, cancelable: true })
			);
		}
		await settle();

		assert.strictEqual(target.textContent.trim(), 'autonamed');
		assert.strictEqual(props.value, 'autonamed');
	}
);
