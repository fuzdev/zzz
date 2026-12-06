// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';

import EditorGroupView from '#lib/EditorGroupView.svelte';
import { DISKFILE_DETAILS_DRAWER_ID } from '#lib/DiskfileDetailsDrawer.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import type { Diskfile } from '#lib/diskfile.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { to_file_tab_address } from '#lib/tab_address.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';
import { install_fake_disk, type FakeDisk, seed_diskfile } from './diskfile_test_helpers.ts';
import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';

/**
 * An editor group: its header — the tabs, then the details toggle for the
 * file shown — its tabs of every kind, and home with none.
 */

// home, the empty state, ends in the footer, which needs the site's context
vi.mock('#lib/PageFooter.svelte', () => ({ default: () => undefined }));

// a terminal tab's view never gets its module: it stays loading, which is all the group needs
vi.mock('#lib/fuz_terminal_module.ts', () => ({
	load_fuz_terminal_module: () => new Promise<WebAssembly.Module>(() => {})
}));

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
	// a backend with a filesystem, so a file tab shows its file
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
		props: { app, component: EditorGroupView, props: { group: app.editor.active_group } }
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

describe('the editor group', () => {
	test('is the tab strip — the explorer is the sidebar’s', async () => {
		await write_file('/w/a.md', 'a');
		const target = render();
		assert.ok(target.querySelector('menu'), 'the tab strip');
		assert.isNull(target.querySelector('[role="tree"]'));
		assert.isNull(target.querySelector('[role="listbox"]'));
	});

	test('with no tab it shows home, and a tab replaces it', async () => {
		const target = render();
		assert.include(to_visible_text(target), 'nice web things for the tired');
		const file = await write_file('/w/a.txt', 'hello');
		app.intents.tab_open({ tab: to_file_tab_address(file.path) });
		flushSync();
		assert.notInclude(to_visible_text(target), 'nice web things for the tired');
	});

	test('a file tab without the filesystem says so, other tabs still show', async () => {
		const file = await write_file('/w/a.txt', 'hello');
		const chat = app.chats.add({ name: 'greetings' });
		app.intents.tab_open({ tab: to_file_tab_address(file.path), permanent: true });
		app.capabilities.backend = { ...app.capabilities.backend!, status: 'failure' };
		const target = render();
		assert.include(to_visible_text(target), 'Filesystem is not available');
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id }, permanent: true });
		flushSync();
		assert.notInclude(to_visible_text(target), 'Filesystem is not available');
		assert.include(to_visible_text(target), 'create new chat with model');
	});
});

describe('a file tab with no file here', () => {
	const settle = async (): Promise<void> => {
		for (let i = 0; i < 5; i++) await tick();
		flushSync();
	};

	test('says the file is gone, its label struck, with nothing to open', async () => {
		const gone = parse_or_throw(DiskfilePath, '/w/gone.txt');
		app.intents.tab_open({ tab: to_file_tab_address(gone) });
		const target = render();
		assert.include(to_visible_text(target), 'looking for the file');
		await settle();
		assert.include(
			to_visible_text(target),
			'There is no file at this path — it was deleted or moved, or never existed.'
		);
		assert.ok(target.querySelector('.editor-tab-button.struck'), 'struck in the strip');
		assert.notInclude(to_visible_text(target), 'open its project');
	});

	test('on disk but not in the index, it says so, offering nothing', async () => {
		const ignored = parse_or_throw(DiskfilePath, '/w/.env');
		const api = app.api as unknown as Record<string, unknown>;
		api.diskfile_read = () =>
			Promise.resolve({
				ok: true,
				value: { contents: 'x', unloaded_reason: null, hash: null, size: 1, ctime: 1, mtime: 1 }
			});
		app.intents.tab_open({ tab: to_file_tab_address(ignored) });
		const target = render();
		await settle();
		assert.include(
			to_visible_text(target),
			"This file is on disk, but the open project's index doesn't hold it."
		);
		assert.notInclude(to_visible_text(target), 'open its project');
		assert.isNull(target.querySelector('.editor-tab-button.struck'));
	});

	test('asks nothing until the filesystem is there, then asks again once forgotten', async () => {
		const gone = parse_or_throw(DiskfilePath, '/w/gone.txt');
		const api = app.api as unknown as Record<string, unknown>;
		let asked = 0;
		api.diskfile_read = () => {
			asked++;
			return Promise.resolve({
				ok: false,
				error: { code: -32602, message: 'no', data: { reason: 'path_not_found' } }
			});
		};
		app.capabilities.backend = { ...app.capabilities.backend!, status: 'pending' };
		app.intents.tab_open({ tab: to_file_tab_address(gone) });
		render();
		await settle();
		assert.strictEqual(asked, 0, 'no filesystem yet');
		app.capabilities.backend = { ...app.capabilities.backend!, status: 'success' };
		await settle();
		assert.strictEqual(asked, 1);
		app.diskfiles.absent.delete(gone);
		await settle();
		assert.strictEqual(asked, 2, 'forgotten, so asked again');
	});

	test('outside the open projects, it offers to open the project holding it', async () => {
		const outside = parse_or_throw(DiskfilePath, '/elsewhere/x.txt');
		const api = app.api as unknown as Record<string, unknown>;
		api.diskfile_read = () =>
			Promise.resolve({
				ok: false,
				error: { code: -32602, message: 'no', data: { reason: 'path_not_allowed' } }
			});
		// `path_open` asks the daemon to open the project holding the file
		const opens: Array<unknown> = [];
		api.project_open = (input: unknown) => {
			opens.push(input);
			return Promise.resolve({ ok: false, error: { code: -32602, message: 'not today' } });
		};
		app.intents.tab_open({ tab: to_file_tab_address(outside) });
		const target = render();
		await settle();
		assert.include(to_visible_text(target), 'This file is outside the open projects.');
		const button = [...target.querySelectorAll('button')].find(
			(b) => b.textContent.trim() === 'open its project'
		);
		assert.ok(button);
		button.click();
		await settle();
		assert.strictEqual(opens.length, 1);
		assert.include(JSON.stringify(opens[0]), outside);
		assert.include(to_visible_text(target), "can't open its project: not today");
	});
});

describe('chat and view tabs in the group', () => {
	test('each renders its label in the strip and its body when selected', () => {
		const chat = app.chats.add({ name: 'greetings' });
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'view', view: 'models', id: 'nope' }, permanent: true });
		const target = render();
		const strip = to_visible_text(target.querySelector('menu')!);
		assert.include(strip, 'greetings');
		assert.include(strip, '[no models nope]');
		// the selected view tab's body: the model page, saying there's none by that name
		assert.include(to_visible_text(target), 'no model found with name "nope"');
		app.intents.tab_select({ tab: { kind: 'chat', id: chat.id } });
		flushSync();
		assert.notInclude(to_visible_text(target), 'no model found');
		// the chat's body: its view, with its threads' controls
		assert.include(to_visible_text(target), 'create new chat with model');
		assert.isNull(details_button(target), "a chat has no file's details");
	});
});

describe('terminal tabs in the group', () => {
	test('stay mounted while hidden, only the selected one visible; a gone one says so', () => {
		const a = app.terminals.add({ command: 'a', status: 'exited' });
		const b = app.terminals.add({ command: 'b', status: 'exited' });
		app.intents.terminal_move({ id: a.id, to: 'editor' });
		app.intents.terminal_move({ id: b.id, to: 'editor' });
		app.intents.tab_open({ tab: { kind: 'view', view: 'jobs' }, permanent: true });
		const target = render();
		/** The kept bodies, each `[shown, inert]`. */
		const kept = (): Array<[boolean, boolean]> =>
			Array.from(target.querySelectorAll<HTMLElement>('.editor-group-kept')).map((el) => [
				el.classList.contains('shown'),
				el.inert
			]);
		assert.deepEqual(kept(), [
			[false, true],
			[false, true]
		]);
		const views = Array.from(target.querySelectorAll('.terminal-view'));
		assert.strictEqual(views.length, 2);
		app.intents.tab_select({ tab: { kind: 'terminal', id: a.id } });
		flushSync();
		assert.deepEqual(kept(), [
			[true, false],
			[false, true]
		]);
		assert.deepEqual(
			Array.from(target.querySelectorAll('.terminal-view')),
			views,
			'the same views: a switch replays nothing'
		);
		const strip = to_visible_text(target.querySelector('menu')!);
		assert.include(strip, a.display_label);
		// the marker is for the eye; the status is in the accessible name
		assert.include(target.querySelector('menu')!.textContent, '(exited)');

		app.intents.tab_open({ tab: { kind: 'terminal', id: create_uuid() } });
		flushSync();
		assert.include(to_visible_text(target.querySelector('menu')!), '[ended terminal]');
		assert.include(to_visible_text(target), 'this terminal isn’t running here');
	});
});

describe('a prompt’s tab', () => {
	test('says its prompt was deleted, beside the list', () => {
		app.prompts.add({ name: 'kept' });
		app.intents.tab_open({
			tab: { kind: 'view', view: 'prompts', id: '00000000-0000-4000-8000-000000000000' },
			permanent: true
		});
		const target = render();
		assert.include(to_visible_text(target), 'this prompt was deleted');
		assert.include(to_visible_text(target), 'kept');
	});
});

describe('the group header', () => {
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
		app.editor.active_group.selected_tab_id = null;
		flushSync();
		assert.strictEqual(app.editor.active_group.ordered_tabs.length, 1);
		assert.isNull(details_button(target), 'no file view, no toggle');

		// a selected tab whose file is gone — one opened for a path nothing is known at
		app.diskfiles.select(parse_or_throw(DiskfilePath, '/gone/x.ts'));
		flushSync();
		assert.include(target.textContent, 'looking for the file');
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
		assert.isFalse(app.editor.active_group.selected_tab?.is_preview, 'pinned');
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
