// @vitest-environment jsdom

import { wait } from '@fuzdev/fuz_util/async.ts';
import { test, assert, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import EditableText from '#lib/EditableText.svelte';

import { settle } from './mount_test_helpers.ts';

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
