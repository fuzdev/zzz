// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, beforeEach, describe, assert } from 'vitest';

import type { DiskfileEditorState } from '#lib/diskfile_editor_state.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { Frontend } from '#lib/frontend.svelte.ts';
import { Diskfile } from '#lib/diskfile.svelte.ts';

import {
	flush_reads,
	install_fake_disk,
	open_file_tab,
	stub_diskfile_saves
} from './diskfile_test_helpers.ts';

// Constants for testing
const TEST_PATH = parse_or_throw(DiskfilePath, '/path/to/test.txt');
const TEST_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/path/');
const TEST_CONTENT = 'This is test content';

// Test suite variables
let app: Frontend;
let test_diskfile: Diskfile;
let editor_state: DiskfileEditorState;

beforeEach(() => {
	// Create a real Zzz instance for each test
	app = stub_diskfile_saves(new Frontend());

	// Create a real diskfile through the registry
	test_diskfile = app.diskfiles.add({
		path: TEST_PATH,
		source_dir: TEST_DIR,
		content: TEST_CONTENT
	});

	// Create the editor state with real components
	editor_state = app.diskfiles.get_editor_state(test_diskfile);
});

describe('disk change detection', () => {
	test('identifies when disk content changes', () => {
		// Initial state - no disk content tracking issues
		assert.strictEqual(editor_state.last_seen_disk_content, TEST_CONTENT);

		// Simulate a change on disk
		const new_disk_content = 'Content changed on disk';
		test_diskfile.content = new_disk_content;

		// Check for disk changes
		editor_state.check_disk_changes();

		// Since there are no user edits, content should be auto-updated
		assert.strictEqual(editor_state.current_content, new_disk_content);
		assert.strictEqual(editor_state.last_seen_disk_content, new_disk_content);
	});

	test('with no user edits automatically updates content and selection', () => {
		// Simulate change on disk
		const disk_content = 'Changed content on disk';
		test_diskfile.content = disk_content;

		// Check for disk changes
		editor_state.check_disk_changes();

		// Content should be auto-updated
		assert.strictEqual(editor_state.current_content, disk_content);
		assert.strictEqual(editor_state.last_seen_disk_content, disk_content);

		// History should have a new entry with disk change flag
		const history = editor_state.history;
		const disk_entry = history.entries.find(
			(entry) => entry.is_disk_change && entry.content === disk_content
		);

		assert.include(disk_entry, {
			content: disk_content,
			is_disk_change: true
		});

		// Selection should point to the new disk change entry
		assert.strictEqual(editor_state.selected_history_entry_id, disk_entry!.id);
	});

	test('ignores null content states', () => {
		// Set up null content states
		test_diskfile.content = null;
		editor_state.last_seen_disk_content = null;

		// Check for disk changes
		editor_state.check_disk_changes();

		// Nothing should happen, no errors
		assert.isNull(editor_state.last_seen_disk_content);
	});

	test('does nothing if disk content matches last seen', () => {
		// Set last seen content
		editor_state.last_seen_disk_content = 'Last seen content';
		test_diskfile.content = 'Last seen content';

		// Check for disk changes
		editor_state.check_disk_changes();

		// Last seen should remain unchanged
		assert.strictEqual(editor_state.last_seen_disk_content, 'Last seen content');
	});

	test('handles first-time initialization correctly', () => {
		// Create a new diskfile with uninitialized last_seen_disk_content
		const new_diskfile = app.diskfiles.add({
			path: parse_or_throw(DiskfilePath, '/new/file.txt'),
			source_dir: parse_or_throw(SerializableDisknode.def.source_dir, '/new/'),
			content: 'Initial content'
		});

		const new_editor_state = app.diskfiles.get_editor_state(new_diskfile);

		// Artificially set last_seen_disk_content to null to simulate first check
		new_editor_state.last_seen_disk_content = null;

		// Check for disk changes
		new_editor_state.check_disk_changes();

		// last_seen_disk_content should be initialized
		assert.strictEqual(new_editor_state.last_seen_disk_content, 'Initial content');
		assert.strictEqual(new_editor_state.current_content, 'Initial content');
	});

	test('with user edits adds disk change to history but preserves user content', () => {
		// First make a user edit
		editor_state.current_content = 'User edited content';
		assert.ok(editor_state.content_was_modified_by_user);

		// Simulate disk change
		test_diskfile.content = 'Changed on disk';
		editor_state.check_disk_changes();

		// User content should be preserved
		assert.strictEqual(editor_state.current_content, 'User edited content');

		// Last seen content should be updated
		assert.strictEqual(editor_state.last_seen_disk_content, 'Changed on disk');

		// Find the disk change entry
		const history = editor_state.history;
		const disk_entry = history.entries.find(
			(entry) => entry.is_disk_change && entry.content === 'Changed on disk'
		);

		assert.include(disk_entry, {
			content: 'Changed on disk',
			is_disk_change: true
		});

		// Selection should not automatically change to disk entry
		assert.notStrictEqual(editor_state.selected_history_entry_id, disk_entry!.id);
	});

	test('skips adding disk change if content matches existing entries', () => {
		// First make a disk change
		test_diskfile.content = 'First disk change';
		editor_state.check_disk_changes();

		const history = editor_state.history;
		const count_after_first = history.entries.length;

		// Now make the same disk change again
		editor_state.check_disk_changes();

		// No new entry should be added
		assert.strictEqual(history.entries.length, count_after_first);
	});

	test('a draft the disk now holds becomes the disk state', () => {
		const history = editor_state.history;
		editor_state.current_content = 'New content on disk';
		const draft_id = editor_state.unsaved_edit_entry_id;
		assert.ok(draft_id);
		assert.strictEqual(editor_state.selected_history_entry_id, draft_id);

		// Make a disk change that matches the draft's content
		test_diskfile.content = 'New content on disk';
		editor_state.check_disk_changes();

		// the draft is gone, recorded as the disk change, and the editor shows it
		assert.isFalse(app.diskfiles.drafts.has(test_diskfile.path));
		assert.ok(history.entries[0]!.is_disk_change);
		assert.strictEqual(history.entries[0]!.content, 'New content on disk');
		assert.strictEqual(history.entries[0]!.id, draft_id, 'the row keeps its identity');
		assert.strictEqual(editor_state.selected_history_entry_id, draft_id);
		assert.isFalse(editor_state.content_was_modified_by_user);
		assert.isFalse(editor_state.disk_conflict);

		// the original and the disk change
		assert.strictEqual(history.entries.length, 2);
	});
});

describe('file history management', () => {
	test('creates history entries for disk changes', () => {
		// Initial state
		const history = editor_state.history;

		// Make a sequence of disk changes
		test_diskfile.content = 'First disk change';
		editor_state.check_disk_changes();

		test_diskfile.content = 'Second disk change';
		editor_state.check_disk_changes();

		// Verify disk change entries exist with correct content
		const firstEntry = history.entries.find(
			(e) => e.content === 'First disk change' && e.is_disk_change
		);

		const secondEntry = history.entries.find(
			(e) => e.content === 'Second disk change' && e.is_disk_change
		);

		assert.include(firstEntry, {
			content: 'First disk change',
			is_disk_change: true
		});

		assert.include(secondEntry, {
			content: 'Second disk change',
			is_disk_change: true
		});
	});

	test('preserves selection when user has made edits', () => {
		// Make a user edit
		editor_state.current_content = 'User edit';
		const selected_id = editor_state.selected_history_entry_id;

		// Simulate disk change
		test_diskfile.content = 'Disk change';
		editor_state.check_disk_changes();

		// Selection should remain on user's edit
		assert.strictEqual(editor_state.selected_history_entry_id, selected_id);
	});

	test('with user selection of older history maintains that selection during disk change', () => {
		// Add entries to history
		const history = editor_state.history;
		const older_entry = history.add_entry('Older entry');

		// Select the older entry
		editor_state.set_content_from_history(older_entry.id);
		assert.strictEqual(editor_state.selected_history_entry_id, older_entry.id);

		// Simulate disk change
		test_diskfile.content = 'New disk content';
		editor_state.check_disk_changes();

		// Selection should remain on the older entry
		assert.strictEqual(editor_state.selected_history_entry_id, older_entry.id);
	});
});

describe('save changes behavior', () => {
	test('save_changes persists content and updates tracking', async () => {
		// Make user edits
		editor_state.current_content = 'User edit to save';

		// Save changes
		await editor_state.save_changes();

		// Content should be saved to disk
		assert.strictEqual(test_diskfile.content, 'User edit to save');

		// Last seen disk content should be updated
		assert.strictEqual(editor_state.last_seen_disk_content, 'User edit to save');

		// User modified flag should be cleared
		assert.ok(!editor_state.content_was_modified_by_user);
	});

	test('a disk change under an edit pauses saving until the user overwrites', async () => {
		editor_state.current_content = 'User edit';

		// changed on disk under the edit
		test_diskfile.content = 'Disk change';
		editor_state.check_disk_changes();
		assert.isTrue(editor_state.has_conflict);

		// a plain save never overwrites it silently
		assert.isFalse(await editor_state.save_changes());
		assert.strictEqual(test_diskfile.content, 'Disk change');
		assert.strictEqual(editor_state.current_content, 'User edit');

		// the user chose to overwrite
		assert.isTrue(await editor_state.save_changes({ overwrite: true }));
		assert.strictEqual(test_diskfile.content, 'User edit');
		assert.strictEqual(editor_state.last_seen_disk_content, 'User edit');
		assert.isFalse(editor_state.has_conflict);
		assert.isFalse(editor_state.disk_conflict);
	});
});

describe('edge cases', () => {
	test('handles empty string disk content correctly', () => {
		// Simulate disk change to empty string
		test_diskfile.content = '';
		editor_state.check_disk_changes();

		// With no user edits, content should be updated to empty
		assert.strictEqual(editor_state.current_content, '');
		assert.strictEqual(editor_state.last_seen_disk_content, '');

		// History should include empty content entry
		const history = editor_state.history;
		const empty_entry = history.entries.find((e) => e.content === '' && e.is_disk_change);

		assert.include(empty_entry, {
			content: '',
			is_disk_change: true
		});
	});

	test('handles disk changes when history is empty', () => {
		// Create a new diskfile with a custom path
		const empty_history_path = parse_or_throw(DiskfilePath, '/empty/history.txt');
		const empty_history_diskfile = app.diskfiles.add({
			path: empty_history_path,
			source_dir: parse_or_throw(SerializableDisknode.def.source_dir, '/empty/'),
			content: 'Initial'
		});

		// Create editor state but clear the history manually
		const empty_history_editor = app.diskfiles.get_editor_state(empty_history_diskfile);

		// Manually clear history entries
		const history = empty_history_editor.history;
		history.entries = [];

		// Simulate disk change
		empty_history_diskfile.content = 'Disk changed';
		empty_history_editor.check_disk_changes();

		// Should handle gracefully without errors
		assert.strictEqual(empty_history_editor.current_content, 'Disk changed');

		// The implementation should create an entry with the disk_change flag
		assert.include(history.entries[0]!, {
			content: 'Disk changed',
			is_disk_change: true
		});
	});

	test('changing diskfile to null content is handled properly', () => {
		// First make an edit
		editor_state.current_content = 'User edit';

		// Change content to null
		test_diskfile.content = null;

		// Check for changes
		editor_state.check_disk_changes();

		// Should not crash; the unloaded file shows no stale text (the edit stays in history)
		assert.strictEqual(editor_state.current_content, '');
		assert.isFalse(editor_state.can_save);
	});

	test('editing to match disk content is handled properly', () => {
		// Set up an initial disk change without selecting it
		test_diskfile.content = 'Disk content';
		editor_state.check_disk_changes();

		// Make user edit to match disk content
		editor_state.current_content = 'Disk content';

		// User modified state should be false since it matches disk content
		assert.ok(!editor_state.content_was_modified_by_user);
	});
});

describe('a clean editor whose content is not loaded', () => {
	test('follows the disk after its tab closed before the first read landed', async () => {
		app = new Frontend();
		const disk = install_fake_disk(app, TEST_DIR);
		const release_reads = disk.hold_reads();
		const loading = disk.load(TEST_PATH, 'v1');
		const diskfile = app.diskfiles.peek(TEST_PATH)!;
		const tab = open_file_tab(app, TEST_PATH);
		editor_state = app.diskfiles.get_editor_state(diskfile);
		// as a prompt's part does, so the editing state survives the close
		app.diskfiles.hold(TEST_PATH);
		app.editor.close_tab(tab);
		release_reads();
		await loading;
		assert.strictEqual(app.diskfiles.find_editor_state(TEST_PATH), editor_state);
		assert.strictEqual(editor_state.current_content, 'v1');
		assert.isFalse(editor_state.content_was_modified_by_user);

		disk.write(TEST_PATH, 'v2');
		await flush_reads();
		assert.strictEqual(editor_state.current_content, 'v2');
		assert.isFalse(editor_state.has_conflict);
	});

	test('follows the disk after its history was cleared', async () => {
		app = new Frontend();
		const disk = install_fake_disk(app, TEST_DIR);
		const diskfile = await disk.load(TEST_PATH, 'v1');
		editor_state = app.diskfiles.get_editor_state(diskfile);
		const v1_id = editor_state.selected_history_entry_id!;
		disk.write(TEST_PATH, 'v2');
		await flush_reads();
		editor_state.set_content_from_history(v1_id);
		disk.write(TEST_PATH, null);
		await flush_reads();
		assert.isFalse(editor_state.content_loaded);
		editor_state.clear_history();
		assert.isFalse(editor_state.content_was_modified_by_user);

		disk.write(TEST_PATH, 'v3');
		await flush_reads();
		assert.strictEqual(editor_state.current_content, 'v3');
		assert.isFalse(editor_state.has_conflict);
	});
});
