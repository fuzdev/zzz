// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { flushSync } from 'svelte';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath } from '#lib/diskfile_types.ts';
import { to_conflict_focus_key } from '#lib/diskfile_save.ts';
import { create_palette_commands } from '#lib/palette_commands.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import {
	flush_reads,
	install_fake_disk,
	open_file_tab,
	type FakeDisk
} from './diskfile_test_helpers.ts';

/**
 * `file_save` — what Ctrl+S calls: the active group's selected file tab, or
 * a named one, saved through the editing state its view made.
 */

const SOURCE_DIR = '/w/';
const A = parse_or_throw(DiskfilePath, '/w/a.txt');
const B = parse_or_throw(DiskfilePath, '/w/b.txt');
const PNG = parse_or_throw(DiskfilePath, '/w/pic.png');

let app: Frontend;
let disk: FakeDisk;

beforeEach(async () => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	// the real `Diskfiles.update` (the monkeypatch stubs it), over the fake disk
	delete (app.diskfiles as { update?: unknown }).update;
	disk = install_fake_disk(app, SOURCE_DIR);
	await disk.load(A, 'a');
	await disk.load(B, 'b');
	await disk.load(PNG, 'png');
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

/** Opens `path` in a tab with an editing state, as its view makes one, holding `edit`. */
const open_edited = (path: DiskfilePath, edit: string) => {
	const tab = open_file_tab(app, path);
	const diskfile = app.diskfiles.peek(path);
	assert.ok(diskfile);
	const editor_state = app.diskfiles.get_editor_state(diskfile);
	editor_state.current_content = edit;
	return { tab, editor_state };
};

const result_of = async (
	input?: Parameters<Frontend['intents']['file_save']>[0]
): Promise<string> => {
	const result = await app.intents.file_save(input);
	assert.ok(result.ok);
	return result.value.result;
};

describe('file_save', () => {
	test('saves the selected file tab by default, or a named tab in a named group', async () => {
		open_edited(A, 'a2');
		assert.strictEqual(await result_of(), 'saved');
		assert.deepEqual(
			disk.updates.map((u) => [u.path, u.content]),
			[[A, 'a2']]
		);
		open_edited(B, 'b2');
		// A selected again, B named
		app.intents.tab_select({ tab: { kind: 'file', path: A } });
		const group = app.editor.active_group.id;
		assert.strictEqual(await result_of({ tab: { kind: 'file', path: B }, group }), 'saved');
		const last = disk.updates.at(-1);
		assert.deepEqual([last?.path, last?.content], [B, 'b2']);
	});

	test('no file tab, or a tab whose view made no editing state, is `no_file`, creating none', async () => {
		assert.strictEqual(await result_of(), 'no_file', 'no tab');
		app.intents.tab_open({ tab: { kind: 'view', view: 'jobs' }, permanent: true });
		assert.strictEqual(await result_of(), 'no_file', 'a view tab');
		open_file_tab(app, PNG);
		assert.strictEqual(await result_of(), 'no_file', 'an image');
		assert.isUndefined(app.diskfiles.find_editor_state(PNG), 'none made for it');
		assert.notInclude(
			create_palette_commands(app, '/files/[...path]').map((c) => c.label),
			'save the file',
			'nor offered'
		);
		assert.strictEqual(disk.updates.length, 0);
	});

	test('a conflict asks the tab’s notice for the focus, by its key, and saves nothing', async () => {
		const { tab, editor_state } = open_edited(A, 'mine');
		disk.write(A, 'theirs');
		await flush_reads();
		flushSync();
		assert.isTrue(editor_state.has_conflict);
		// asked of the view, which takes it as it renders — dropped after the update with none here
		const requested = vi.spyOn(app.ui, 'request_element_focus');
		assert.strictEqual(await result_of(), 'not_saved');
		assert.deepEqual(requested.mock.calls, [[to_conflict_focus_key(tab.id)]]);
		assert.strictEqual(disk.updates.length, 0);
		assert.include(
			create_palette_commands(app, '/files/[...path]').map((c) => c.label),
			'save the file',
			'offered for an editing view’s tab'
		);
	});

	test('a group that is not there refuses', async () => {
		const result = await app.intents.file_save({ group: create_uuid() });
		assert.isFalse(result.ok);
	});
});
