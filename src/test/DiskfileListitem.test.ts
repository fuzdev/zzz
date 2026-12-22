// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';

import DiskfileListitem from '#lib/DiskfileListitem.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';

import {
	assert_markers_outside_truncation,
	install_fake_disk,
	type FakeDisk
} from './diskfile_test_helpers.ts';
import { mount_in_app } from './mount_test_helpers.ts';

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const PATH_A = parse_or_throw(DiskfilePath, '/w/a.txt');

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	app = new Frontend();
	disk = install_fake_disk(app, SOURCE_DIR);
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('DiskfileListitem', () => {
	test('marks a file with unsaved changes, without creating editing state', async () => {
		const a = await disk.load(PATH_A, 'v1');
		const { target } = mount_in_app(app, cleanups, DiskfileListitem, { path: a.path });
		const item = target.querySelector('[role="button"]');
		assert.ok(item);
		assert.isUndefined(app.diskfiles.find_editor_state(a.path));
		assert.notInclude(target.textContent, '●');

		app.diskfiles.get_editor_state(a).current_content = 'draft';
		flushSync();

		assert.include(target.textContent, '●');
		assert.include(item.getAttribute('aria-label'), 'unsaved changes');
	});

	test('Space and a click preview, Enter and a double click open, like the tree', async () => {
		const a = await disk.load(PATH_A, 'v1');
		const calls: Array<boolean> = [];
		const { target } = mount_in_app(app, cleanups, DiskfileListitem, {
			path: a.path,
			onselect: (_path: DiskfilePath, open_not_preview: boolean) => calls.push(open_not_preview)
		});
		const item = target.querySelector('[role="button"]');
		assert.ok(item);
		const key = (k: string): void => {
			item.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
		};
		key(' ');
		key('Enter');
		key('a'); // ignored
		item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
		item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
		assert.deepEqual(calls, [false, true, false, true]);
	});

	test('only the path truncates, so its markers show past a long path', async () => {
		app.zzz_dir = '/w/'; // so the path shows relative, as `a.txt`
		const a = await disk.load(PATH_A, 'v1');
		app.diskfiles.get_editor_state(a).current_content = 'draft';
		app.diskfiles.remove_by_path(PATH_A); // kept for its draft, deleted on disk
		flushSync();
		assert.isTrue(a.deleted_on_disk);
		const { target } = mount_in_app(app, cleanups, DiskfileListitem, { path: a.path });
		assert_markers_outside_truncation(target, 'a.txt');
	});
});
