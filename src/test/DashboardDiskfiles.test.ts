// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';

import DashboardDiskfiles from '#lib/DashboardDiskfiles.svelte';
import { DISKFILE_DETAILS_DRAWER_ID } from '#lib/DiskfileDetailsDrawer.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import type { Diskfile } from '#lib/diskfile.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { to_file_tab_address } from '#lib/tab_address.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';
import { install_fake_disk, type FakeDisk, seed_diskfile } from './diskfile_test_helpers.ts';
import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';
import { FUZ_TERMINAL_KEYS_ATTRIBUTE } from '#lib/fuz_terminal/fuz_terminal_key_target.ts';

/**
 * The files page's header: the tabs, then the details toggle for the file
 * shown.
 */

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

// jsdom has no Web Animations, which Svelte transitions use
const animate_original = Element.prototype.animate as Element['animate'] | undefined;
const animate_stub = function (this: Element): Animation {
	const animation = {
		onfinish: null as (() => void) | null,
		cancel: () => {},
		finished: Promise.resolve()
	};
	queueMicrotask(() => animation.onfinish?.());
	return animation as unknown as Animation;
};

// jsdom has no `ResizeObserver`, which the file explorer's list uses
beforeEach(() => {
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	Element.prototype.animate = animate_stub;
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
	// a backend with a filesystem, so the page shows its files
	app.capabilities.backend = {
		name: 'backend',
		data: null,
		status: 'success',
		message_id: null,
		error_message: null,
		updated: 1
	};
	app.zzz_dir = '/w/';
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	if (animate_original) {
		Element.prototype.animate = animate_original;
	} else {
		delete (Element.prototype as Partial<Element>).animate;
	}
});

const write_file = (path: string, contents: string): Promise<Diskfile> => disk.load(path, contents);

const render = () => {
	const target = document.createElement('div');
	document.body.append(target);
	const mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: DashboardDiskfiles, props: {} }
	});
	flushSync();
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
		flushSync();
	});
	return target;
};

const details_button = (target: HTMLElement): HTMLButtonElement | null =>
	target.querySelector<HTMLButtonElement>(`button[aria-controls="${DISKFILE_DETAILS_DRAWER_ID}"]`);

describe('the files page', () => {
	test('is the editor group alone — the explorer is the sidebar’s', async () => {
		await write_file('/w/a.md', 'a');
		const target = render();
		assert.ok(target.querySelector('menu'), 'the tab strip');
		assert.isNull(target.querySelector('[role="tree"]'));
		assert.isNull(target.querySelector('[role="listbox"]'));
	});
});

describe('DashboardDiskfiles header', () => {
	test('the details toggle shows only with a file view', async () => {
		await write_file('/w/a.txt', 'hello');
		const target = render();
		assert.isNull(details_button(target), 'no tab, no toggle');

		const a = seed_diskfile(app, parse_or_throw(DiskfilePath, '/w/a.txt'));
		assert.ok(a);
		app.diskfiles.select(a.path, true);
		flushSync();
		assert.ok(details_button(target));
	});

	test('it is an icon, named by its label and stating whether the drawer is open', async () => {
		const a = await write_file('/w/a.txt', 'hello');
		app.diskfiles.select(a.path, true);
		const target = render();
		const button = details_button(target);
		assert.ok(button);
		assert.strictEqual(to_visible_text(button), '', 'icon only');
		assert.ok(button.querySelector('svg'));
		assert.strictEqual(button.getAttribute('aria-label'), 'hide the file details');
		assert.strictEqual(button.title, 'hide the file details');
		assert.strictEqual(button.getAttribute('aria-expanded'), 'true');
		assert.ok(document.getElementById(DISKFILE_DETAILS_DRAWER_ID), 'it controls the drawer');
	});

	test('a click toggles the setting, and the file view follows', async () => {
		const a = await write_file('/w/a.txt', 'hello');
		app.diskfiles.select(a.path, true);
		const target = render();
		const button = details_button(target);
		assert.ok(button);
		assert.ok(target.querySelector('.details-drawer-content'));

		button.click();
		flushSync();
		assert.isFalse(app.workspace.show_diskfile_details);
		assert.strictEqual(button.getAttribute('aria-expanded'), 'false');
		assert.strictEqual(button.getAttribute('aria-label'), 'show the file details');
		assert.isNull(target.querySelector('.details-drawer-content'));

		button.click();
		flushSync();
		assert.isTrue(app.workspace.show_diskfile_details);
		assert.ok(target.querySelector('.details-drawer-content'));
	});

	test('with tabs but no file view, no toggle shows', async () => {
		const a = await write_file('/w/a.txt', 'hello');
		app.diskfiles.select(a.path, true);
		const target = render();
		assert.ok(details_button(target));

		// no tab selected
		app.diskfiles.editor.active_group.selected_tab_id = null;
		flushSync();
		assert.strictEqual(app.diskfiles.editor.active_group.ordered_tabs.length, 1);
		assert.isNull(details_button(target), 'no file view, no toggle');

		// a selected tab whose file is gone — one opened for a path nothing is known at
		app.diskfiles.select(parse_or_throw(DiskfilePath, '/gone/x.ts'));
		flushSync();
		assert.include(target.textContent, 'this tab has no diskfile');
		assert.isNull(details_button(target));
	});

	test('the toggle sits at the top, not stretched to the tabs', async () => {
		const a = await write_file('/w/a.txt', 'hello');
		app.diskfiles.select(a.path, true);
		const target = render();
		assert.isTrue(details_button(target)?.classList.contains('align-self:flex-start'));
	});

	test('with no tabs, no toggle shows', () => {
		const target = render();
		assert.isNull(details_button(target));
	});
});

describe('closing a tab', () => {
	test("the close button drops a clean file's editing state and cell, keeping its record", async () => {
		const a = await write_file('/w/a.txt', 'hello');
		app.diskfiles.select(a.path, true);
		const target = render();
		assert.ok(app.diskfiles.find_editor_state(a.path), 'the view made one');
		const close = target.querySelector<HTMLButtonElement>('button[title="close tab"]');
		assert.ok(close);
		close.click();
		flushSync();
		await new Promise<void>((resolve) => queueMicrotask(resolve));
		assert.isUndefined(app.diskfiles.find_editor_state(a.path));
		assert.isUndefined(app.diskfiles.peek(a.path));
		assert.ok(app.diskfiles.get_by_path(a.path), 'its record stays');
	});

	test('a preview tab moving to another file drops the clean one it showed', async () => {
		const a = await write_file('/w/a.txt', 'A');
		const b = await write_file('/w/b.txt', 'B');
		app.diskfiles.select(a.path);
		render();
		assert.ok(app.diskfiles.find_editor_state(a.path));
		app.diskfiles.select(b.path);
		flushSync();
		await new Promise<void>((resolve) => queueMicrotask(resolve));
		assert.isUndefined(app.diskfiles.find_editor_state(a.path));
		assert.ok(app.diskfiles.find_editor_state(b.path));
	});
});

describe('selecting a tab', () => {
	/** The strip's tab button named `name`. */
	const tab_button = (target: HTMLElement, name: string): HTMLElement => {
		const button = target.querySelector<HTMLElement>(`[role="button"][aria-label^="Tab ${name}"]`);
		assert.ok(button, name);
		return button;
	};

	test('a click focuses its editor, its caret and selection restored', async () => {
		const a = await write_file('/w/a.txt', 'alpha beta gamma');
		const b = await write_file('/w/b.txt', 'one two three');
		app.diskfiles.select(a.path, true);
		app.diskfiles.select(b.path, true);
		app.diskfiles.select(a.path);
		const target = render();
		const textarea = (): HTMLTextAreaElement => {
			const el = target.querySelector('textarea');
			assert.ok(el);
			return el;
		};
		textarea().focus();
		textarea().setSelectionRange(6, 10);

		tab_button(target, 'b.txt').click();
		flushSync();
		assert.strictEqual(textarea().value, 'one two three');
		assert.strictEqual(document.activeElement, textarea(), "b's editor takes the focus");

		tab_button(target, 'a.txt').click();
		flushSync();
		const restored = textarea();
		assert.strictEqual(restored.value, 'alpha beta gamma');
		assert.strictEqual(document.activeElement, restored, 'focused, so the selection paints');
		assert.strictEqual(restored.selectionStart, 6);
		assert.strictEqual(restored.selectionEnd, 10);
	});

	test('a double-click pins a preview tab, the focus back in its editor', async () => {
		const a = await write_file('/w/a.txt', 'alpha');
		app.diskfiles.select(a.path);
		const target = render();
		const tab = tab_button(target, 'a.txt');
		tab.focus(); // each click's mousedown focuses the tab
		tab.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
		flushSync();
		tab.focus();
		tab.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
		flushSync();
		assert.isFalse(app.diskfiles.editor.active_group.selected_tab?.is_preview, 'pinned');
		assert.strictEqual(document.activeElement, target.querySelector('textarea'));
	});

	test('a click on a comparing tab focuses the diff’s base picker, not the hidden editor', async () => {
		const a = await write_file('/w/a.txt', 'alpha');
		const b = await write_file('/w/b.txt', 'beta');
		app.diskfiles.select(a.path, true);
		app.diskfiles.select(b.path, true);
		app.intents.file_compare_set({ tab: to_file_tab_address(a.path), base: 'disk' });
		const target = render();
		tab_button(target, 'a.txt').click();
		flushSync();
		await tick();
		const select = target.querySelector('select');
		assert.ok(select, 'the diff shows');
		assert.strictEqual(document.activeElement, select);
		assert.isNull(app.ui.pending_element_to_focus_key);
	});

	test('a tab with no editor leaves no focus pending to pull in later', async () => {
		const wav = await write_file('/w/a.wav', 'RIFF');
		const txt = await write_file('/w/b.txt', 'hello');
		app.diskfiles.select(wav.path);
		const target = render();
		tab_button(target, 'a.wav').click();
		flushSync();
		await tick();
		assert.isNull(app.ui.pending_element_to_focus_key, 'dropped once nothing took it');

		// the explorer holds the focus as it previews a text file into the same tab
		const outside = document.createElement('button');
		document.body.append(outside);
		cleanups.push(() => outside.remove());
		outside.focus();
		app.diskfiles.select(txt.path);
		flushSync();
		await tick();
		assert.ok(target.querySelector('textarea'), 'the text file shows');
		assert.strictEqual(document.activeElement, outside, 'the focus stays put');
	});
});

describe("the files page's tab chords", () => {
	const press = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
		const event = new KeyboardEvent('keydown', {
			key: 'q',
			ctrlKey: true,
			bubbles: true,
			cancelable: true,
			...init
		});
		target.dispatchEvent(event);
		flushSync();
		return event;
	};

	test("Ctrl+Q closes the selected tab, but not from a terminal's keys", async () => {
		const a = await write_file('/w/a.txt', 'hello');
		app.diskfiles.select(a.path, true);
		const target = render();
		const terminal = target.appendChild(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		assert.isFalse(press(terminal, {}).defaultPrevented, "a terminal's key is the terminal's");
		// one a terminal took (`preventDefault`) from anywhere, an exited view's root among them
		const taken = new KeyboardEvent('keydown', {
			key: 'q',
			ctrlKey: true,
			bubbles: true,
			cancelable: true
		});
		target.addEventListener('keydown', (e) => e.preventDefault(), { once: true });
		target.dispatchEvent(taken);
		flushSync();
		assert.ok(app.diskfiles.editor.active_group.selected_tab, 'still open');
		assert.ok(press(document.body, {}).defaultPrevented);
		assert.isUndefined(app.diskfiles.editor.active_group.selected_tab ?? undefined, 'closed');
	});
});
