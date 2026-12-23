// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, tick } from 'svelte';

import type { Chat } from '#lib/chat.svelte.ts';
import EditorGroupView from '#lib/EditorGroupView.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';

import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';
import { mount_in_app, settle, stub_element_animate, type_into } from './mount_test_helpers.ts';

/** Two chats' tabs in one group, whose one `ChatTabView` shows whichever is selected. */

let app: Frontend;
let restore_animate: () => void;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	restore_animate = stub_element_animate();
	app = new Frontend();
	app.capabilities.init_backend_check = () => Promise.resolve();
	app.models.add({ name: 'test-model', provider_name: 'claude' });
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
	restore_animate();
	vi.unstubAllGlobals();
});

const add_multi_chat = (name: string): Chat => {
	const chat = app.chats.add({ name, view_mode: 'multi' });
	const model = app.models.find_by_name('test-model');
	assert.ok(model);
	chat.add_thread(model);
	return chat;
};

const show_chat = (chat: Chat): void => {
	app.intents.tab_open({ tab: { kind: 'chat', id: chat.id }, permanent: true });
	flushSync();
};

const render_group = (): HTMLElement =>
	mount_in_app(app, cleanups, EditorGroupView, { group: app.editor.active_group }).target;

/** The multi view's own button, the first of its kind in the view, ahead of the threads'. */
const find_multi_view_button = (target: HTMLElement, selector: string): HTMLButtonElement => {
	const button = target.querySelector<HTMLButtonElement>(`.column-bg-1 ${selector}`);
	assert.ok(button, selector);
	return button;
};

describe('ChatView across chats', () => {
	test("a chat's cleared input isn't restored into the next chat shown", () => {
		const a = add_multi_chat('a');
		const b = add_multi_chat('b');
		show_chat(a);
		const target = render_group();
		a.main_input = 'for a';
		flushSync();
		find_multi_view_button(target, 'button[title="clear"]').click();
		flushSync();
		assert.strictEqual(a.main_input, '');

		show_chat(b);
		const restore = find_multi_view_button(target, 'button[title="restore"]');
		assert.isTrue(restore.disabled, 'nothing of its own to restore');
		restore.click();
		flushSync();
		assert.strictEqual(b.main_input, '');
	});

	test("a chat's send in flight doesn't hold the next chat's send", () => {
		const a = add_multi_chat('a');
		const b = add_multi_chat('b');
		show_chat(a);
		const target = render_group();
		a.main_input = 'hi';
		flushSync();
		const sending = vi.spyOn(a, 'send_to_all').mockReturnValue(new Promise(() => {}));
		const sent = vi.spyOn(b, 'send_to_all').mockResolvedValue(1);
		find_multi_view_button(target, '.pending-button').click();
		flushSync();
		assert.strictEqual(sending.mock.calls.length, 1);

		show_chat(b);
		b.main_input = 'hello';
		flushSync();
		find_multi_view_button(target, '.pending-button').click();
		flushSync();
		assert.deepEqual(sent.mock.calls, [['hello']]);
	});

	test('a send that sends nothing restores its text to its own chat', async () => {
		const a = add_multi_chat('a');
		const b = add_multi_chat('b');
		show_chat(a);
		const target = render_group();
		a.main_input = 'for a';
		flushSync();
		const sending = Promise.withResolvers<number>();
		vi.spyOn(a, 'send_to_all').mockReturnValue(sending.promise);
		find_multi_view_button(target, '.pending-button').click();
		flushSync();
		assert.strictEqual(a.main_input, '');

		show_chat(b);
		sending.resolve(0);
		await settle();
		assert.deepEqual([a.main_input, b.main_input], ['for a', '']);
	});

	for (const view_mode of ['multi', 'simple'] as const) {
		test(`a name being edited isn't saved to the next chat shown, in the ${view_mode} view`, async () => {
			const a = add_multi_chat('a');
			const b = add_multi_chat('b');
			a.view_mode = view_mode;
			b.view_mode = view_mode;
			show_chat(a);
			const target = render_group();
			target.querySelector<HTMLElement>('.column-section [role="button"]')!.click();
			await tick();
			const input = target.querySelector<HTMLInputElement>('.column-section input[type="text"]');
			assert.ok(input);
			type_into(input, 'renamed a');

			show_chat(b);
			input.dispatchEvent(new Event('blur'));
			await settle();
			assert.deepEqual([a.name, b.name], ['renamed a', 'b']);
		});
	}
});
