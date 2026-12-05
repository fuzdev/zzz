// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, beforeEach, afterEach, describe, assert } from 'vitest';

import type { DiskfileEditorState } from '#lib/diskfile_editor_state.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { Frontend } from '#lib/frontend.svelte.ts';
import type { Diskfile } from '#lib/diskfile.svelte.ts';
import type { EditorTab } from '#lib/editor_tab.svelte.ts';
import { to_file_tab_address } from '#lib/tab_address.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { open_file_tab } from './diskfile_test_helpers.ts';

/**
 * A tab's view state (`EditorTab`): the compare (`compare_base`,
 * `comparing`, `compare_base_content`) and the markdown mode, set through
 * `file_compare_set` and `markdown_mode_set` — kept by the tab, so another
 * tab of the file, or a new one, starts without them. The diff is from the
 * disk content or a history entry to `current_content`.
 */

const PATH = parse_or_throw(DiskfilePath, '/w/a.txt');
const OTHER = parse_or_throw(DiskfilePath, '/w/b.txt');
const MD = parse_or_throw(DiskfilePath, '/w/c.md');
const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const TAB = to_file_tab_address(PATH);

let app: Frontend;
let diskfile: Diskfile;
let editor_state: DiskfileEditorState;
let tab: EditorTab;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	diskfile = app.diskfiles.add({ path: PATH, source_dir: SOURCE_DIR, content: 'v1' });
	editor_state = app.diskfiles.get_editor_state(diskfile);
	tab = open_file_tab(app, PATH);
});

afterEach(() => {
	app.dispose();
});

describe('comparing in a tab', () => {
	test('is off until chosen', () => {
		assert.isNull(tab.compare_base);
		assert.isFalse(tab.comparing);
		assert.strictEqual(tab.compare_base_content, 'v1');
	});

	test('`file_compare_set` compares against the disk, and `null` stops it', () => {
		editor_state.current_content = 'mine';
		assert.deepEqual(app.intents.file_compare_set({ tab: TAB, base: 'disk' }), { found: true });
		assert.isTrue(tab.comparing);
		assert.strictEqual(tab.compare_base_content, 'v1');
		assert.strictEqual(editor_state.current_content, 'mine', 'the edit is untouched');
		assert.isTrue(editor_state.can_edit, 'comparing changes nothing the editor takes');

		assert.deepEqual(app.intents.file_compare_set({ tab: TAB, base: null }), { found: true });
		assert.isFalse(tab.comparing);
		assert.isNull(tab.compare_base);
	});

	test('a clean file compares too, its base its own content', () => {
		app.intents.file_compare_set({ tab: TAB, base: 'disk' });
		assert.isTrue(tab.comparing);
		assert.strictEqual(tab.compare_base_content, editor_state.current_content);
	});

	test('a file whose content is not loaded is not compared, the choice kept', () => {
		app.diskfiles.add({ path: OTHER, source_dir: SOURCE_DIR });
		const other = open_file_tab(app, OTHER);
		app.intents.file_compare_set({ tab: to_file_tab_address(OTHER), base: 'disk' });
		assert.strictEqual(other.compare_base, 'disk');
		assert.isFalse(other.comparing);
		assert.isNull(other.compare_base_content);
	});

	test('a history entry is the base when chosen', () => {
		const entry = editor_state.history.add_entry('older');
		editor_state.current_content = 'mine';
		app.intents.file_compare_set({ tab: TAB, base: entry.id });
		assert.strictEqual(tab.compare_base_entry?.id, entry.id);
		assert.strictEqual(tab.compare_base_content, 'older');
	});

	test('the draft entry can be the base', () => {
		editor_state.current_content = 'mine';
		const draft_id = editor_state.unsaved_edit_entry_id;
		assert.ok(draft_id);
		app.intents.file_compare_set({ tab: TAB, base: draft_id });
		assert.strictEqual(tab.compare_base_content, 'mine');
	});

	test('an entry gone from the history falls back to the disk', () => {
		const entry = editor_state.history.add_entry('older');
		app.intents.file_compare_set({ tab: TAB, base: entry.id });
		editor_state.clear_history();
		assert.isTrue(tab.comparing, 'still compared');
		assert.isNull(tab.compare_base_entry);
		assert.strictEqual(tab.compare_base_content, 'v1');
	});

	test('the choice is the tab’s, with no editing state made for it', () => {
		app.diskfiles.add({ path: OTHER, source_dir: SOURCE_DIR, content: 'b' });
		const other = open_file_tab(app, OTHER);
		app.intents.file_compare_set({ tab: to_file_tab_address(OTHER), base: 'disk' });
		assert.isUndefined(app.diskfiles.find_editor_state(OTHER));
		assert.strictEqual(other.compare_base, 'disk');
		assert.isNull(tab.compare_base, 'another tab is untouched');
	});

	test('a group with no tab there answers `found: false`, and an unknown group is refused', () => {
		assert.deepEqual(
			app.intents.file_compare_set({ tab: to_file_tab_address(OTHER), base: 'disk' }),
			{ found: false }
		);
		assert.throws(
			() =>
				app.intents.file_compare_set({
					tab: TAB,
					group: '00000000-0000-4000-8000-000000000000' as never,
					base: 'disk'
				}),
			/no such editor group/
		);
		assert.isNull(tab.compare_base);
	});

	test("closing the file's tab takes its compare along: a new tab of the file shows the editor", () => {
		app.intents.file_compare_set({ tab: TAB, base: 'disk' });
		app.intents.tab_close({ tab: TAB });
		const reopened = open_file_tab(app, PATH);
		assert.notStrictEqual(reopened, tab);
		assert.isNull(reopened.compare_base);
		assert.isFalse(reopened.comparing);
	});

	test('reopening the closed tab brings its compare back', () => {
		app.intents.file_compare_set({ tab: TAB, base: 'disk' });
		app.intents.tab_close({ tab: TAB });
		const { tab: address } = app.intents.tab_reopen_closed();
		assert.deepEqual(address, TAB);
		const reopened = app.diskfiles.editor.active_group.get(TAB);
		assert.ok(reopened);
		assert.strictEqual(reopened.compare_base, 'disk');
		assert.isTrue(reopened.comparing);
	});

	test('`diff_split_toggle` toggles, or sets, a choice every diff shares', () => {
		assert.isFalse(app.workspace.diff_split);
		assert.deepEqual(app.intents.diff_split_toggle(), { split: true });
		assert.deepEqual(app.intents.diff_split_toggle({ split: true }), { split: true });
		assert.deepEqual(app.intents.diff_split_toggle({ split: false }), { split: false });
		assert.isFalse(app.workspace.diff_split);
	});

	test('refuses a base that is not one', () => {
		assert.throws(() => app.intents.file_compare_set({ tab: TAB, base: 'nope' }));
		assert.isNull(tab.compare_base);
	});
});

describe('the markdown mode in a tab', () => {
	test('defaults to split, or preview when the content cannot load', () => {
		app.diskfiles.add({ path: MD, source_dir: SOURCE_DIR, content: '# a' });
		const md = open_file_tab(app, MD);
		assert.isNull(md.markdown_mode);
		assert.strictEqual(md.markdown_view_mode, 'split');
	});

	test('`markdown_mode_set` sets the tab’s, not another tab’s of the file', () => {
		app.diskfiles.add({ path: MD, source_dir: SOURCE_DIR, content: '# a' });
		const md = open_file_tab(app, MD);
		assert.deepEqual(
			app.intents.markdown_mode_set({ tab: to_file_tab_address(MD), mode: 'preview' }),
			{ found: true }
		);
		assert.strictEqual(md.markdown_view_mode, 'preview');

		// a new tab of the file — the old one closed — starts at the default
		app.intents.tab_close({ tab: to_file_tab_address(MD) });
		const fresh = open_file_tab(app, MD);
		assert.strictEqual(fresh.markdown_view_mode, 'split');
	});

	test('a tab that is not a markdown file’s keeps the mode, inert', () => {
		assert.deepEqual(app.intents.markdown_mode_set({ tab: TAB, mode: 'source' }), {
			found: true
		});
		assert.strictEqual(tab.markdown_mode, 'source');
	});

	test('a group with no tab there answers `found: false`', () => {
		assert.deepEqual(
			app.intents.markdown_mode_set({ tab: to_file_tab_address(MD), mode: 'preview' }),
			{ found: false }
		);
	});
});

describe('the preview tab', () => {
	test('reused for another file, forgets the last file’s view state', () => {
		app.diskfiles.add({ path: OTHER, source_dir: SOURCE_DIR, content: 'b' });
		app.diskfiles.add({ path: MD, source_dir: SOURCE_DIR, content: '# a' });
		const group = app.diskfiles.editor.active_group;
		const preview = group.preview(to_file_tab_address(OTHER));
		app.intents.file_compare_set({ tab: to_file_tab_address(OTHER), base: 'disk' });
		app.intents.markdown_mode_set({ tab: to_file_tab_address(OTHER), mode: 'source' });
		preview.text_position = {
			selection_start: 1,
			selection_end: 1,
			selection_direction: 'none',
			scroll_top: 5,
			scroll_left: 0
		};
		preview.preview_position = { scroll_top: 9, scroll_left: 0 };
		const generation = preview.view_generation;

		assert.strictEqual(group.preview(to_file_tab_address(MD)), preview, 'the same tab, reused');
		assert.isNull(preview.compare_base);
		assert.isNull(preview.markdown_mode);
		assert.isNull(preview.text_position);
		assert.isNull(preview.preview_position);
		assert.notStrictEqual(preview.view_generation, generation);
	});

	test('a renamed file’s tab keeps its view state', async () => {
		app.intents.file_compare_set({ tab: TAB, base: 'disk' });
		app.diskfiles.editor.active_group.move_path(PATH, OTHER);
		assert.strictEqual(tab.compare_base, 'disk');
	});
});
