// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { wait } from '@fuzdev/fuz_util/async.ts';
import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync, type Component } from 'svelte';

import DiskfileCloseDialog from '#lib/DiskfileCloseDialog.svelte';
import DiskfileEditorView from '#lib/DiskfileEditorView.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';

import {
	answer_update,
	install_fake_disk,
	stub_diskfile_saves,
	with_file_tab,
	write_externally,
	type FakeDisk,
	type HeldUpdateResult
} from './diskfile_test_helpers.ts';
import {
	click_button,
	find_button,
	mount_in_app,
	stub_element_animate,
	textarea_of,
	type MountedInApp
} from './mount_test_helpers.ts';

/** The question a tab with a draft asks before it closes: save, don't save, or cancel. */

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const PATH_A = parse_or_throw(DiskfilePath, '/w/a.txt');
const PATH_B = parse_or_throw(DiskfilePath, '/w/b.txt');

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

// jsdom has no modal dialogs
const dialog_proto = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
const originals = { showModal: dialog_proto.showModal, close: dialog_proto.close };

let restore_animate: () => void;

beforeEach(() => {
	restore_animate = stub_element_animate();
	dialog_proto.showModal = function (this: HTMLDialogElement) {
		this.open = true;
	};
	dialog_proto.close = function (this: HTMLDialogElement) {
		this.open = false;
	};
	app = stub_diskfile_saves(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	dialog_proto.showModal = originals.showModal;
	dialog_proto.close = originals.close;
	restore_animate();
});

const render = (component: Component<any>, props: Record<string, unknown>): MountedInApp =>
	mount_in_app(app, cleanups, component, with_file_tab(app, props));

describe('DiskfileCloseDialog', () => {
	const setup_pending = async () => {
		const a = await disk.load(PATH_A, 'v1');
		app.diskfiles.select(a.path, true);
		const tab = app.editor.active_group.by_path.get(a.path);
		assert.ok(tab);
		const editor_state = app.diskfiles.get_editor_state(a);
		editor_state.current_content = 'draft';
		const view = render(DiskfileCloseDialog, {});
		assert.isNull(view.target.querySelector('dialog'));
		assert.isFalse(app.editor.request_close_tab(tab));
		flushSync();
		assert.ok(view.target.querySelector('dialog'), 'asks');
		return { a, tab, editor_state, view };
	};

	test('a project switch hides the question, keeping it, and queues no focus for the hidden tab', async () => {
		const ELSEWHERE = parse_or_throw(DiskfileDirectoryPath, '/elsewhere/');
		app.projects.add({ root: SOURCE_DIR });
		app.projects.add({ root: ELSEWHERE });
		const { tab, view } = await setup_pending();
		app.ui.pending_element_to_focus_key = null;

		app.intents.project_activate({ root: ELSEWHERE });
		flushSync();
		await Promise.resolve();

		assert.isNull(view.target.querySelector('dialog'));
		assert.ok(tab.group.pending_close_request, 'still asked in its group');
		assert.isNull(app.ui.pending_element_to_focus_key ?? null);
	});

	test('save writes the draft and closes the tab', async () => {
		const { a, tab, view } = await setup_pending();
		click_button(view.target, 'save');
		await wait();
		flushSync();

		assert.strictEqual(a.content, 'draft');
		assert.isFalse(app.editor.active_group.items.by_id.has(tab.id));
		assert.isNull(view.target.querySelector('dialog'));
	});

	test("don't save discards the draft into the history and closes the tab", async () => {
		const { a, tab, editor_state, view } = await setup_pending();
		click_button(view.target, "don't save");
		// closed at once; the async intent is recorded when it settles
		await Promise.resolve();
		await Promise.resolve();
		assert.deepEqual(
			app.recent_intents.entries.at(-1)?.input,
			{
				tab: { kind: 'file', path: a.path },
				group: app.editor.active_group.id,
				choice: 'discard'
			},
			'through the intent'
		);

		assert.strictEqual(a.content, 'v1');
		assert.isFalse(editor_state.has_unsaved_edits);
		assert.ok(
			editor_state.history.entries.some(
				(entry) => entry.content === 'draft' && entry.is_discarded_edit
			)
		);
		assert.isFalse(app.editor.active_group.items.by_id.has(tab.id));
	});

	test('a dormant draft offers to keep it, closing the tab with the draft kept', async () => {
		app.scoped_dirs = ['/elsewhere/'];
		// shown while the file's project closes, so the tab's workspace stays open (a closed
		// project's own workspace is parked, its tabs with it)
		app.projects.add({ root: parse_or_throw(DiskfileDirectoryPath, '/elsewhere/') });
		app.projects.add({ root: SOURCE_DIR });
		const { a, tab, view } = await setup_pending();
		app.projects.remove_by_root(SOURCE_DIR);
		flushSync();

		assert.include(view.target.textContent, "its project isn't open");
		assert.isNull(
			Array.from(view.target.querySelectorAll('button')).find(
				(b) => b.textContent.trim() === 'save'
			) ?? null
		);
		click_button(view.target, 'keep draft');
		await Promise.resolve();
		await Promise.resolve();
		assert.deepEqual(app.recent_intents.entries.at(-1)?.input, {
			tab: { kind: 'file', path: a.path },
			group: app.editor.active_group.id,
			choice: 'keep'
		});

		assert.isFalse(app.editor.active_group.items.by_id.has(tab.id));
		assert.strictEqual(app.diskfiles.drafts.get(a.path)?.text, 'draft');
		assert.isTrue(a.uncovered, 'kept for the draft');
		assert.strictEqual(disk.updates.length, 0);
	});

	test('save writes the draft, not an older entry the editor shows', async () => {
		const a = await disk.load(PATH_A, 'v1');
		app.diskfiles.select(a.path, true);
		const tab = app.editor.active_group.by_path.get(a.path);
		assert.ok(tab);
		const editor_state = app.diskfiles.get_editor_state(a);
		await write_externally(disk, PATH_A, 'v2');
		editor_state.current_content = 'DRAFT';
		const v1 = editor_state.history.entries.find((entry) => entry.content === 'v1');
		assert.ok(v1);
		editor_state.set_content_from_history(v1.id);
		const view = render(DiskfileCloseDialog, {});
		app.editor.request_close_tab(tab);
		flushSync();

		click_button(view.target, 'save');
		await wait();
		flushSync();

		assert.strictEqual(a.content, 'DRAFT');
		assert.isFalse(app.editor.active_group.items.by_id.has(tab.id));
	});

	test('cancel while the save is in flight keeps the tab', async () => {
		const { tab, view } = await setup_pending();
		const deferred = Promise.withResolvers<HeldUpdateResult>();
		app.diskfiles.update = (_path, content) =>
			deferred.promise.then((result) => answer_update(content, result));

		click_button(view.target, 'save');
		click_button(view.target, 'cancel');
		deferred.resolve({ ok: true, value: null });
		await wait();
		flushSync();

		assert.ok(app.editor.active_group.items.by_id.has(tab.id));
	});

	test('a cancel during the save keeps the tab when the close was asked twice', async () => {
		const { a, tab } = await setup_pending();
		const deferred = Promise.withResolvers<HeldUpdateResult>();
		app.diskfiles.update = (_path, content) =>
			deferred.promise.then((result) => answer_update(content, result));
		const address = { kind: 'file', path: a.path } as const;
		const group = tab.group.id;

		const saving = app.intents.tab_close_resolve({ tab: address, group, choice: 'save' });
		assert.deepEqual(app.intents.tab_close({ tab: address, group }), { result: 'asking' });
		const cancelled = await app.intents.tab_close_resolve({
			tab: address,
			group,
			choice: 'cancel'
		});
		assert.ok(cancelled.ok);
		assert.strictEqual(cancelled.value.result, 'kept_open');
		deferred.resolve({ ok: true, value: null });
		const saved = await saving;

		assert.ok(saved.ok);
		assert.strictEqual(saved.value.result, 'kept_open');
		assert.ok(app.editor.active_group.items.by_id.has(tab.id));
	});

	test('a failure never shows on another file’s close in the same, reused tab', async () => {
		const a = await disk.load(PATH_A, 'v1');
		const b = await disk.load(PATH_B, 'b');
		app.diskfiles.select(a.path);
		const tab = app.editor.active_group.by_path.get(a.path);
		assert.ok(tab);
		app.diskfiles.get_editor_state(a).current_content = 'draft';
		assert.strictEqual(tab.group.preview_tab, tab, 'still a preview');
		app.diskfiles.update = () =>
			Promise.resolve({ ok: false, error: { code: -32603, message: 'disk full' } });
		const view = render(DiskfileCloseDialog, {});
		app.editor.request_close_tab(tab);
		flushSync();
		click_button(view.target, 'save');
		await wait();
		flushSync();
		assert.include(view.target.textContent, 'disk full');

		app.intents.tab_open({ tab: { kind: 'file', path: b.path } });
		assert.strictEqual(app.editor.active_group.by_path.get(b.path), tab, 'the tab is reused');
		app.diskfiles.get_editor_state(b).current_content = 'b draft';
		app.editor.request_close_tab(tab);
		flushSync();

		assert.include(view.target.querySelector('dialog')?.textContent, 'b.txt');
		assert.notInclude(view.target.textContent, 'disk full');
	});

	test('a failure shows for its own close only', async () => {
		const { a, tab, editor_state, view } = await setup_pending();
		app.diskfiles.update = () =>
			Promise.resolve({ ok: false, error: { code: -32603, message: 'disk full' } });

		click_button(view.target, 'save');
		await wait();
		flushSync();
		assert.include(view.target.textContent, 'disk full');

		click_button(view.target, 'cancel');
		const b = await disk.load(PATH_B, 'b');
		app.diskfiles.select(b.path, true);
		app.diskfiles.get_editor_state(b).current_content = 'b draft';
		const b_tab = app.editor.active_group.by_path.get(b.path);
		assert.ok(b_tab);
		app.editor.request_close_tab(b_tab);
		flushSync();

		assert.ok(view.target.querySelector('dialog'));
		assert.notInclude(view.target.textContent, 'disk full');
		// the first file's close was cancelled, its draft kept
		assert.ok(app.editor.active_group.items.by_id.has(tab.id));
		assert.strictEqual(a.content, 'v1');
		assert.isTrue(editor_state.has_unsaved_edits);
	});

	test("after don't save, focus moves to the next tab's editor", async () => {
		const b = await disk.load(PATH_B, 'b');
		const a = await disk.load(PATH_A, 'v1');
		app.diskfiles.select(b.path, true);
		app.diskfiles.select(a.path, true);
		const tab = app.editor.active_group.by_path.get(a.path);
		assert.ok(tab);
		app.diskfiles.get_editor_state(a).current_content = 'draft';
		const b_view = render(DiskfileEditorView, { diskfile: b });
		const dialog = render(DiskfileCloseDialog, {});
		app.editor.request_close_tab(tab);
		flushSync();

		click_button(dialog.target, "don't save");
		flushSync();

		assert.strictEqual(app.editor.active_group.selected_path, b.path);
		assert.strictEqual(document.activeElement, textarea_of(b_view.target));
	});

	test("when it lapses, focus moves to the kept tab's editor", async () => {
		const { a, editor_state, view } = await setup_pending();
		const a_view = render(DiskfileEditorView, { diskfile: a });

		editor_state.discard_draft();
		flushSync();

		assert.isNull(view.target.querySelector('dialog'));
		assert.strictEqual(document.activeElement, textarea_of(a_view.target));
	});

	test('cancel leaves focus to the native dialog', async () => {
		const { view } = await setup_pending();
		click_button(view.target, 'cancel');
		assert.isNull(app.ui.pending_element_to_focus_key);
	});

	test('cancel closes the native dialog in the document, which returns the focus', async () => {
		const opener = document.createElement('button');
		document.body.append(opener);
		cleanups.push(() => opener.remove());
		opener.focus();
		// as a browser does it: a close returns the focus, but not of a dialog already removed
		dialog_proto.close = function (this: HTMLDialogElement) {
			this.open = false;
			if (this.isConnected) opener.focus();
		};
		const { view } = await setup_pending();
		find_button(view.target, 'cancel').focus();
		click_button(view.target, 'cancel');

		assert.isNull(view.target.querySelector('dialog'));
		assert.strictEqual(document.activeElement, opener);
	});

	test('cancel answers the asked group when the returned focus activates another', async () => {
		const { a, tab, view } = await setup_pending();
		const asked = tab.group;
		app.intents.group_split();
		const other = app.editor.active_group;
		assert.notStrictEqual(other, asked);
		const b = await disk.load(PATH_B, 'b');
		app.diskfiles.select(b.path, true);
		app.intents.tab_close({ tab: { kind: 'file', path: a.path }, group: other.id });
		app.intents.group_focus({ group: asked.id });
		app.intents.tab_close({ tab: { kind: 'file', path: a.path }, group: asked.id });
		flushSync();
		// as the focus returned into the other group does (`EditorGroupView`'s `onfocusin`)
		dialog_proto.close = function (this: HTMLDialogElement) {
			this.open = false;
			app.intents.group_focus({ group: other.id });
		};
		click_button(view.target, 'cancel');

		assert.isTrue(asked.pending_close_request === null, 'the question is answered');
	});

	test('a question in the group the returned focus activates opens in turn', async () => {
		const { a, tab, view } = await setup_pending();
		const asked = tab.group;
		app.intents.group_split();
		const other = app.editor.active_group;
		const b = await disk.load(PATH_B, 'b');
		app.diskfiles.select(b.path, true);
		app.intents.tab_close({ tab: { kind: 'file', path: a.path }, group: other.id });
		app.diskfiles.get_editor_state(b).current_content = 'b draft';
		app.intents.tab_close({ tab: { kind: 'file', path: b.path }, group: other.id });
		app.intents.group_focus({ group: asked.id });
		app.intents.tab_close({ tab: { kind: 'file', path: a.path }, group: asked.id });
		flushSync();
		dialog_proto.close = function (this: HTMLDialogElement) {
			this.open = false;
			app.intents.group_focus({ group: other.id });
		};
		click_button(view.target, 'cancel');
		flushSync();

		assert.isNull(asked.pending_close_request);
		const next = view.target.querySelector('dialog');
		assert.isTrue(next?.open);
		assert.include(next?.textContent, 'b.txt');
	});

	test('closes itself when the draft is discarded elsewhere', async () => {
		const { editor_state, view } = await setup_pending();
		editor_state.discard_draft();
		flushSync();
		assert.isNull(view.target.querySelector('dialog'));
	});

	test('cancel keeps the tab and the draft', async () => {
		const { tab, editor_state, view } = await setup_pending();
		click_button(view.target, 'cancel');

		assert.ok(app.editor.active_group.items.by_id.has(tab.id));
		assert.isTrue(editor_state.has_unsaved_edits);
		assert.isNull(view.target.querySelector('dialog'));
	});
});
