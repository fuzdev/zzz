// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync, type Component } from 'svelte';

import DiskfileEditorView from '#lib/DiskfileEditorView.svelte';
import PartEditorForDiskfile from '#lib/PartEditorForDiskfile.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePart } from '#lib/part.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';

import {
	install_fake_disk,
	seed_diskfile,
	stub_diskfile_saves,
	with_file_tab,
	write_externally,
	type FakeDisk
} from './diskfile_test_helpers.ts';
import {
	click_button,
	mount_in_app,
	stub_element_animate,
	textarea_of,
	type_into,
	type MountedInApp
} from './mount_test_helpers.ts';

/** A file part's editor, a view over the file's shared editing state, as a file tab's is. */

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const PATH_A = parse_or_throw(DiskfilePath, '/w/a.txt');
const PATH_B = parse_or_throw(DiskfilePath, '/w/b.txt');

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

let restore_animate: () => void;

beforeEach(() => {
	restore_animate = stub_element_animate();
	app = stub_diskfile_saves(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	restore_animate();
});

const render = (component: Component<any>, props: Record<string, unknown>): MountedInApp =>
	mount_in_app(app, cleanups, component, with_file_tab(app, props));

describe('PartEditorForDiskfile', () => {
	const setup = async () => {
		const a = await disk.load(PATH_A, 'disk v1');
		const part = new DiskfilePart({ app, json: { path: PATH_A } });
		return { a, part };
	};

	test('follows external changes, so a save never reverts them', async () => {
		const { a, part } = await setup();
		const view = render(PartEditorForDiskfile, { diskfile_part: part });
		assert.strictEqual(textarea_of(view.target).value, 'disk v1');

		await write_externally(disk, PATH_A, 'disk v2');
		flushSync();
		assert.strictEqual(textarea_of(view.target).value, 'disk v2');
		assert.strictEqual(part.content, 'disk v2');

		type_into(textarea_of(view.target), 'disk v2, edited');
		assert.strictEqual(part.content, 'disk v2, edited');
		assert.isTrue(await app.diskfiles.get_editor_state(a).save_changes());
		assert.strictEqual(a.content, 'disk v2, edited');
	});

	test('the part keeps tracking the file after the editor unmounts', async () => {
		const { part } = await setup();
		const view = render(PartEditorForDiskfile, { diskfile_part: part });
		assert.strictEqual(part.content, 'disk v1');
		view.destroy();

		await write_externally(disk, PATH_A, 'disk v2');

		assert.strictEqual(part.content, 'disk v2');
	});

	test('shares the draft with a file tab’s editor', async () => {
		const { a, part } = await setup();
		const files_view = render(DiskfileEditorView, { diskfile: a });
		type_into(textarea_of(files_view.target), 'typed in a tab');
		files_view.destroy();

		const part_view = render(PartEditorForDiskfile, { diskfile_part: part });

		assert.strictEqual(textarea_of(part_view.target).value, 'typed in a tab');
		assert.strictEqual(part.content, 'typed in a tab');
	});

	test("a file's cleared text isn't restored into the next file picked", async () => {
		const { part } = await setup();
		await disk.load(PATH_B, '');
		const { target } = render(PartEditorForDiskfile, { diskfile_part: part });
		const find_button_titled = (title: string): HTMLButtonElement => {
			const button = target.querySelector<HTMLButtonElement>(`button[title="${title}"]`);
			assert.ok(button, title);
			return button;
		};
		find_button_titled('clear').click();
		flushSync();
		assert.strictEqual(part.content, '');

		part.path = PATH_B;
		flushSync();
		const restore = find_button_titled('restore');
		assert.isTrue(restore.disabled, 'nothing of its own to restore');
		restore.click();
		flushSync();
		assert.strictEqual(part.content, '');
		assert.isFalse(app.diskfiles.drafts.has(PATH_B));
	});
});

describe('PartEditorForDiskfile deleted on disk', () => {
	test('shows a draft-kept deleted file, and discarding lets it go', async () => {
		await write_externally(disk, PATH_B, 'b'); // takes the auto-selected tab, so a has none
		const a = await disk.load(PATH_A, 'v1');
		assert.isFalse(app.editor.active_group.by_path.has(a.path));
		const part = new DiskfilePart({ app, json: { path: PATH_A } });
		const view = render(PartEditorForDiskfile, { diskfile_part: part });
		type_into(textarea_of(view.target), 'part draft');

		app.diskfiles.remove_by_path(PATH_A);
		flushSync();

		assert.isTrue(a.deleted_on_disk);
		assert.strictEqual(textarea_of(view.target).value, 'part draft');
		assert.include(view.target.textContent, 'deleted on disk');

		click_button(view.target, 'discard them');

		assert.isUndefined(seed_diskfile(app, PATH_A));
		assert.isUndefined(part.diskfile);
	});
});
