// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';

import EditorTabListitem from '#lib/EditorTabListitem.svelte';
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

describe('EditorTabListitem', () => {
	test('only the path truncates, so its markers show past a long path', async () => {
		app.zzz_dir = '/w/'; // so the path shows relative, as `a.txt`
		const a = await disk.load(PATH_A, 'v1');
		app.diskfiles.select(a.path, true);
		const tab = app.editor.active_group.by_path.get(a.path);
		assert.ok(tab);
		app.diskfiles.get_editor_state(a).current_content = 'draft';
		app.diskfiles.remove_by_path(PATH_A); // kept for its draft, deleted on disk
		flushSync();
		assert.isTrue(a.deleted_on_disk);
		const { target } = mount_in_app(app, cleanups, EditorTabListitem, {
			tab,
			onselect: () => {},
			onclose: () => {},
			onpin: () => {}
		});
		assert_markers_outside_truncation(target, 'a.txt');
	});
});
