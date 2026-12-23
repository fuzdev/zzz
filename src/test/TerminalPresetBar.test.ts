// @vitest-environment jsdom

import { test, assert, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import TerminalPresetBar from '#lib/TerminalPresetBar.svelte';

import { type_into } from './mount_test_helpers.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

test("the Enter that confirms an input method's text doesn't save the preset", () => {
	const created: Array<[name: string, command: string, args: Array<string>]> = [];
	const target = document.createElement('div');
	document.body.append(target);
	const mounted = mount(TerminalPresetBar, {
		target,
		props: {
			presets: [],
			onrun: () => {},
			oncreate: (name, command, args) => created.push([name, command, args])
		}
	});
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
	});
	flushSync();
	target.querySelector<HTMLButtonElement>('button[title="add preset"]')!.click();
	flushSync();
	const command = target.querySelector<HTMLInputElement>('.preset-input-command');
	assert.ok(command);
	type_into(command, 'htop');

	const press_enter = (init: KeyboardEventInit = {}): void => {
		command.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })
		);
		flushSync();
	};
	press_enter({ isComposing: true });
	assert.deepEqual(created, []);
	// eslint-disable-next-line @typescript-eslint/no-deprecated
	press_enter({ keyCode: 229 }); // Safari's
	assert.deepEqual(created, []);
	press_enter();
	assert.deepEqual(created, [['htop', 'htop', []]]);
});
