// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import DiskfileView from '#lib/DiskfileView.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { to_file_tab_address } from '#lib/tab_address.ts';
import type { EditorTab } from '#lib/editor_tab.svelte.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';
import { install_fake_disk, type FakeDisk } from './diskfile_test_helpers.ts';

/**
 * A tab's caret and selection kept across its view hiding and showing
 * (`editor_tab_view_position.svelte.ts`), through the real `tab_*`
 * intents. jsdom lays nothing out, so scroll isn't seen here — the restore
 * of a scroll is a browser walk item.
 */

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const PATH_A = parse_or_throw(DiskfilePath, '/w/a.txt');
const PATH_B = parse_or_throw(DiskfilePath, '/w/b.txt');
const PATH_MD = parse_or_throw(DiskfilePath, '/w/c.md');
const TAB_A = to_file_tab_address(PATH_A);
const TAB_B = to_file_tab_address(PATH_B);
const TAB_MD = to_file_tab_address(PATH_MD);

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
});

/** The active group's selected tab's view, as `DiskfileTabView` mounts it. */
const render_selected = (): HTMLElement => {
	const target = document.createElement('div');
	document.body.append(target);
	const group = (): EditorTab => app.diskfiles.editor.active_group.selected_tab!;
	const mounted = mount(FrontendContextHarness, {
		target,
		props: {
			app,
			component: DiskfileView,
			props: {
				get tab() {
					return group();
				},
				get diskfile() {
					return group().diskfile;
				}
			}
		}
	});
	flushSync();
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
		flushSync();
	});
	return target;
};

const textarea_of = (target: HTMLElement): HTMLTextAreaElement => {
	const textarea = target.querySelector('textarea');
	assert.ok(textarea);
	return textarea;
};

const select = (
	textarea: HTMLTextAreaElement,
	start: number,
	end: number,
	direction: 'forward' | 'backward'
): void => {
	textarea.focus();
	textarea.setSelectionRange(start, end, direction);
};

const tab_at = (address: typeof TAB_A): EditorTab => {
	const tab = app.diskfiles.editor.active_group.get(address);
	assert.ok(tab);
	return tab;
};

test("switching tabs keeps each tab's caret and selection", async () => {
	await disk.load(PATH_A, 'alpha beta gamma');
	await disk.load(PATH_B, 'one two three');
	app.intents.tab_open({ tab: TAB_A, permanent: true });
	app.intents.tab_open({ tab: TAB_B, permanent: true });
	app.intents.tab_select({ tab: TAB_A });
	const target = render_selected();
	select(textarea_of(target), 6, 10, 'backward');

	app.intents.tab_select({ tab: TAB_B });
	flushSync();
	assert.strictEqual(textarea_of(target).value, 'one two three');
	assert.deepInclude(tab_at(TAB_A).text_position, {
		selection_start: 6,
		selection_end: 10,
		selection_direction: 'backward'
	});
	select(textarea_of(target), 4, 4, 'forward');

	app.intents.tab_select({ tab: TAB_A });
	flushSync();
	const a = textarea_of(target);
	assert.strictEqual(a.value, 'alpha beta gamma');
	assert.strictEqual(a.selectionStart, 6);
	assert.strictEqual(a.selectionEnd, 10);
	assert.strictEqual(a.selectionDirection, 'backward');

	app.intents.tab_select({ tab: TAB_B });
	flushSync();
	assert.strictEqual(textarea_of(target).selectionStart, 4, "b's own");
});

test('a reopened closed tab comes back with its caret', async () => {
	await disk.load(PATH_A, 'alpha beta gamma');
	await disk.load(PATH_B, 'one two three');
	app.intents.tab_open({ tab: TAB_B, permanent: true });
	app.intents.tab_open({ tab: TAB_A, permanent: true });
	const target = render_selected();
	select(textarea_of(target), 11, 16, 'forward');

	app.intents.tab_close({ tab: TAB_A });
	flushSync();
	assert.strictEqual(textarea_of(target).value, 'one two three');
	app.intents.tab_reopen_closed();
	flushSync();

	const a = textarea_of(target);
	assert.strictEqual(a.value, 'alpha beta gamma');
	assert.strictEqual(a.selectionStart, 11);
	assert.strictEqual(a.selectionEnd, 16);
});

test('a new tab of a closed file starts afresh, not where the old tab was', async () => {
	await disk.load(PATH_A, 'alpha beta gamma');
	await disk.load(PATH_B, 'one two three');
	app.intents.tab_open({ tab: TAB_B, permanent: true });
	app.intents.tab_open({ tab: TAB_A, permanent: true });
	const target = render_selected();
	select(textarea_of(target), 11, 16, 'forward');
	app.intents.tab_close({ tab: TAB_A });
	flushSync();

	app.intents.tab_open({ tab: TAB_A, permanent: true });
	flushSync();
	assert.isNull(tab_at(TAB_A).text_position);
	// where setting the value leaves it, not the old tab's selection
	assert.strictEqual(textarea_of(target).selectionStart, textarea_of(target).selectionEnd);
});

test("a markdown mode switch keeps the source pane's caret, which the preview alone unmounts", async () => {
	await disk.load(PATH_MD, '# title\n\nsome text');
	app.intents.tab_open({ tab: TAB_MD, permanent: true });
	const target = render_selected();
	select(textarea_of(target), 3, 7, 'forward');

	app.intents.markdown_mode_set({ tab: TAB_MD, mode: 'preview' });
	flushSync();
	assert.isNull(target.querySelector('textarea'));
	assert.strictEqual(to_visible_text(target.querySelector('h1')!), 'title');

	app.intents.markdown_mode_set({ tab: TAB_MD, mode: 'source' });
	flushSync();
	const source = textarea_of(target);
	assert.strictEqual(source.selectionStart, 3);
	assert.strictEqual(source.selectionEnd, 7);
});

test('a position past a text that shrank lands at its end', async () => {
	await disk.load(PATH_A, 'alpha beta gamma');
	await disk.load(PATH_B, 'one');
	app.intents.tab_open({ tab: TAB_A, permanent: true });
	app.intents.tab_open({ tab: TAB_B, permanent: true });
	tab_at(TAB_B).text_position = {
		selection_start: 10,
		selection_end: 14,
		selection_direction: 'none',
		scroll_top: 0,
		scroll_left: 0
	};
	const target = render_selected();
	const b = textarea_of(target);
	assert.strictEqual(b.selectionStart, 3);
	assert.strictEqual(b.selectionEnd, 3);
});

test('a view hidden before its content arrived leaves the tab’s position as it was', async () => {
	await disk.load(PATH_A, 'alpha beta gamma');
	await disk.load(PATH_B, 'one two three');
	app.intents.tab_open({ tab: TAB_A, permanent: true });
	app.intents.tab_open({ tab: TAB_B, permanent: true });
	const kept = {
		selection_start: 2,
		selection_end: 2,
		selection_direction: 'none',
		scroll_top: 0,
		scroll_left: 0
	} as const;
	const a_tab = tab_at(TAB_A);
	a_tab.text_position = kept;
	// unloaded, as a parked tab's file is on its project's reopen
	const a = app.diskfiles.peek(PATH_A)!;
	a.content = null;
	app.intents.tab_select({ tab: TAB_A });
	const target = render_selected();
	assert.strictEqual(textarea_of(target).value, '');

	app.intents.tab_select({ tab: TAB_B });
	flushSync();
	assert.strictEqual(a_tab.text_position, kept);
});

test("a preview tab reused for another file takes none of the last file's caret", async () => {
	await disk.load(PATH_A, 'alpha beta gamma');
	await disk.load(PATH_B, 'one two three');
	app.intents.tab_open({ tab: TAB_A });
	const target = render_selected();
	const tab = tab_at(TAB_A);
	assert.isTrue(tab.is_preview);
	select(textarea_of(target), 6, 10, 'backward');

	app.intents.tab_open({ tab: TAB_B });
	flushSync();
	assert.strictEqual(tab_at(TAB_B), tab, 'the same tab, reused');
	assert.strictEqual(textarea_of(target).value, 'one two three');
	assert.isNull(tab.text_position, "the last file's caret isn't written into it");
	assert.notStrictEqual(textarea_of(target).selectionStart, 6);
});

test('a tab shown under a compare restores its caret once the compare ends', async () => {
	await disk.load(PATH_A, 'alpha beta gamma');
	await disk.load(PATH_B, 'one two three');
	app.intents.tab_open({ tab: TAB_A, permanent: true });
	app.intents.tab_open({ tab: TAB_B, permanent: true });
	app.intents.tab_select({ tab: TAB_A });
	const target = render_selected();
	select(textarea_of(target), 6, 10, 'forward');
	app.intents.file_compare_set({ tab: TAB_A, base: 'disk' });
	app.intents.tab_select({ tab: TAB_B });
	flushSync();
	const kept = tab_at(TAB_A).text_position;
	assert.deepInclude(kept, { selection_start: 6, selection_end: 10 });

	// shown under the compare: hidden, so nothing restored and nothing written back
	app.intents.tab_select({ tab: TAB_A });
	flushSync();
	assert.notStrictEqual(textarea_of(target).selectionStart, 6);
	app.intents.tab_select({ tab: TAB_B });
	flushSync();
	assert.strictEqual(tab_at(TAB_A).text_position, kept, 'left as it was');

	app.intents.tab_select({ tab: TAB_A });
	flushSync();
	app.intents.file_compare_set({ tab: TAB_A, base: null });
	flushSync();
	assert.strictEqual(textarea_of(target).selectionStart, 6);
	assert.strictEqual(textarea_of(target).selectionEnd, 10);
});

test("a markdown tab shown under a compare restores its source pane's caret once the compare ends", async () => {
	await disk.load(PATH_MD, '# title\n\nsome text');
	await disk.load(PATH_B, 'one two three');
	app.intents.tab_open({ tab: TAB_MD, permanent: true });
	app.intents.tab_open({ tab: TAB_B, permanent: true });
	app.intents.tab_select({ tab: TAB_MD });
	const target = render_selected();
	select(textarea_of(target), 3, 7, 'forward');
	app.intents.file_compare_set({ tab: TAB_MD, base: 'disk' });
	app.intents.tab_select({ tab: TAB_B });
	flushSync();
	const kept = tab_at(TAB_MD).text_position;
	assert.deepInclude(kept, { selection_start: 3, selection_end: 7 });

	app.intents.tab_select({ tab: TAB_MD });
	flushSync();
	assert.notStrictEqual(textarea_of(target).selectionStart, 3);
	app.intents.tab_select({ tab: TAB_B });
	flushSync();
	assert.strictEqual(tab_at(TAB_MD).text_position, kept, 'left as it was');

	app.intents.tab_select({ tab: TAB_MD });
	flushSync();
	app.intents.file_compare_set({ tab: TAB_MD, base: null });
	flushSync();
	assert.strictEqual(textarea_of(target).selectionStart, 3);
	assert.strictEqual(textarea_of(target).selectionEnd, 7);
});
