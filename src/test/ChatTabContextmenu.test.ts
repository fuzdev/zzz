// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import ChatTabContextmenu from '#lib/ChatTabContextmenu.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import type { ChatTabAddress } from '#lib/action_specs.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import ContextmenuHarness from './ContextmenuHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';

let app: Frontend;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const open_menu_for = (address: ChatTabAddress): void => {
	app.intents.tab_open({ tab: address, permanent: true });
	const tab = app.editor.active_group.get(address);
	assert.ok(tab);
	const target = document.createElement('div');
	document.body.append(target);
	const mounted = mount(FrontendContextHarness, {
		target,
		props: {
			app,
			component: ContextmenuHarness,
			props: { menu: ChatTabContextmenu, props: { tab, address } }
		}
	});
	flushSync();
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
		flushSync();
	});
	target
		.querySelector('.contextmenu-target')!
		.dispatchEvent(
			new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
		);
	flushSync();
};

const menu_texts = (): Array<string> =>
	Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).map((el) =>
		el.textContent.trim()
	);

describe('ChatTabContextmenu', () => {
	test("a chat's tab offers its close beside the chat's own entries", () => {
		const chat = app.chats.add();
		open_menu_for({ kind: 'chat', id: chat.id });
		const texts = menu_texts();
		assert.include(texts, 'close tab');
		assert.include(texts, 'chat');
	});

	test("a deleted chat's tab offers only its close", () => {
		open_menu_for({ kind: 'chat', id: create_uuid() });
		assert.deepEqual(menu_texts(), ['close tab']);
	});
});
