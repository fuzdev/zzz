// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, beforeEach, describe, assert } from 'vitest';
import { allow_logged_error, expect_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';

import {
	SAVE_ERROR_CHANGED_AGAIN,
	SAVE_ERROR_DELETED_ON_DISK,
	type DiskfileEditorState
} from '#lib/diskfile_editor_state.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { Frontend } from '#lib/frontend.svelte.ts';
import type { Diskfile } from '#lib/diskfile.svelte.ts';

import {
	content_hash,
	flush_reads,
	install_fake_disk,
	type FakeDisk
} from './diskfile_test_helpers.ts';

/**
 * A save carries the hash of the disk content it's based on, and the backend
 * writes only if the file, read again just before, still holds it — so a write
 * the frontend hasn't heard of yet shows as a conflict, unless it lands in the
 * gap before the rename.
 */

const PATH = parse_or_throw(DiskfilePath, '/w/a.txt');
const OTHER = parse_or_throw(DiskfilePath, '/w/b.txt');
const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');

let app: Frontend;
let diskfile: Diskfile;
let editor_state: DiskfileEditorState;
let disk: FakeDisk;

/** What each `diskfile_update` sent: its content and base. */
const sent = (): Array<[string, string | undefined]> =>
	disk.updates.map((update) => [update.content, update.expected_hash]);

beforeEach(async () => {
	app = new Frontend();
	disk = install_fake_disk(app, SOURCE_DIR);
	diskfile = await disk.load(PATH, 'v1');
	editor_state = app.diskfiles.get_editor_state(diskfile);
});

describe('the base a save sends', () => {
	test('is the hash of the disk content last read', async () => {
		assert.strictEqual(diskfile.content_hash, content_hash('v1'));
		assert.strictEqual(editor_state.last_seen_disk_hash, content_hash('v1'));

		editor_state.current_content = 'mine';
		assert.isTrue(await editor_state.save_changes());

		assert.deepEqual(sent(), [['mine', content_hash('v1')]]);
		assert.strictEqual(disk.files.get(PATH), 'mine');
		// moved by our own save's response, before its broadcast's re-read
		assert.strictEqual(editor_state.last_seen_disk_hash, content_hash('mine'));
		assert.strictEqual(diskfile.content_hash, content_hash('v1'), 'the diskfile waits for a read');
	});

	test('a save queued behind another is based on what that one wrote', async () => {
		editor_state.current_content = 'a';
		const release = disk.hold_updates();
		const first = editor_state.save_changes();
		editor_state.current_content = 'ab';
		const second = editor_state.save_changes();
		release();

		assert.isTrue(await first);
		assert.isTrue(await second);
		assert.deepEqual(sent(), [
			['a', content_hash('v1')],
			['ab', content_hash('a')]
		]);
		assert.strictEqual(disk.files.get(PATH), 'ab');
	});

	test.each([
		['text', 'a'],
		['an empty file', '']
	])(
		'a save queued behind one of %s says so when the content stops being loadable',
		async (_label, first_content) => {
			editor_state.current_content = first_content;
			const release = disk.hold_updates();
			const first = editor_state.save_changes();
			editor_state.current_content = 'ab';
			const second = editor_state.save_changes();
			disk.write(PATH, null);
			await flush_reads();
			assert.strictEqual(diskfile.content_status, 'unloadable');
			// the first write still lands
			disk.files.set(PATH, 'v1');
			release();

			assert.isTrue(await first);
			assert.isFalse(await second, "'ab' was never written");
			assert.deepEqual(sent(), [[first_content, content_hash('v1')]]);
			assert.strictEqual(
				editor_state.save_error,
				"not saved — content not loaded — the file isn't UTF-8 text"
			);
			assert.strictEqual(editor_state.draft?.text, 'ab', 'the draft kept');
		}
	);

	test('a queued save with nothing new to write succeeds though the content stops being loadable', async () => {
		editor_state.current_content = 'a';
		const release = disk.hold_updates();
		const first = editor_state.save_changes();
		const second = editor_state.save_changes();
		disk.write(PATH, null);
		await flush_reads();
		disk.files.set(PATH, 'v1');
		release();

		assert.isTrue(await first);
		assert.isTrue(await second);
		assert.isNull(editor_state.save_error);
	});

	test.each([
		['text', 'a'],
		['an empty file', '']
	])(
		'a save of %s settles once read back, though the content stopped being loadable before it landed',
		async (_label, content) => {
			editor_state.current_content = content;
			const release = disk.hold_updates();
			const saving = editor_state.save_changes();
			disk.write(PATH, null);
			await flush_reads();
			assert.strictEqual(diskfile.content_status, 'unloadable');
			// the write still lands
			disk.files.set(PATH, 'v1');
			release();

			assert.isTrue(await saving);

			disk.write(PATH, content);
			await flush_reads();
			assert.strictEqual(diskfile.content, content);
			assert.isNull(editor_state.draft, 'nothing is left unsaved');
			assert.isFalse(editor_state.dirty);
			assert.strictEqual(editor_state.current_content, content);
		}
	);

	test('a save replaced by an unloadable file before its reply keeps the draft', async () => {
		editor_state.current_content = 'mine';
		// the write lands at once, its reply held
		const { diskfile_update } = app.api;
		const reply = Promise.withResolvers<void>();
		app.api.diskfile_update = async (input) => {
			const result = await diskfile_update(input);
			await reply.promise;
			return result;
		};
		const saving = editor_state.save_changes();
		await flush_reads();
		assert.strictEqual(disk.files.get(PATH), 'mine');
		disk.write(PATH, null);
		await flush_reads();
		assert.strictEqual(diskfile.content_status, 'unloadable');
		reply.resolve();

		assert.isTrue(await saving);
		assert.strictEqual(editor_state.draft?.text, 'mine', 'the disk no longer holds it');
		assert.isTrue(editor_state.dirty);
		assert.isFalse(editor_state.can_drop);

		disk.write(PATH, 'V3');
		await flush_reads();
		assert.strictEqual(editor_state.current_content, 'mine', 'the draft kept');
		assert.isTrue(editor_state.has_conflict);
	});

	test('a picked entry whose save landed while unloaded follows the disk once read back', async () => {
		editor_state.current_content = 'mine';
		assert.isTrue(await editor_state.save_changes());
		disk.write(PATH, 'mine');
		await flush_reads();
		const v1 = editor_state.history.entries.find((entry) => entry.content === 'v1')!;
		editor_state.set_content_from_history(v1.id);
		const release = disk.hold_updates();
		const saving = editor_state.save_changes();
		disk.write(PATH, null);
		await flush_reads();
		// the write still lands
		disk.files.set(PATH, 'mine');
		release();
		assert.isTrue(await saving);
		disk.write(PATH, 'v1');
		await flush_reads();
		assert.isFalse(editor_state.dirty);

		disk.write(PATH, 'V3');
		await flush_reads();
		assert.strictEqual(editor_state.current_content, 'V3');
		assert.isFalse(editor_state.has_conflict);
	});

	test('typing back to the saved text before its broadcast is read settles', async () => {
		editor_state.current_content = 'a';
		const release = disk.hold_updates();
		const saving = editor_state.save_changes();
		editor_state.current_content = 'ab';
		release();
		assert.isTrue(await saving);
		editor_state.current_content = 'a';

		disk.write(PATH, 'a');
		await flush_reads();
		assert.strictEqual(diskfile.content, 'a');
		assert.isNull(editor_state.draft, 'nothing is left unsaved');
		assert.isFalse(editor_state.dirty);
	});

	test('typing back to an earlier save stays an edit while a newer save is in flight', async () => {
		editor_state.current_content = 'a';
		assert.isTrue(await editor_state.save_changes());
		editor_state.current_content = 'ab';
		const release = disk.hold_updates();
		const saving = editor_state.save_changes();
		editor_state.current_content = 'a';
		// the first save's broadcast is read before the second save lands
		disk.write(PATH, 'a');
		await flush_reads();
		release();
		assert.isTrue(await saving);
		assert.strictEqual(disk.files.get(PATH), 'ab');
		assert.strictEqual(editor_state.draft?.text, 'a', "the disk holds 'ab'");
		assert.isFalse(editor_state.can_drop);

		disk.write(PATH, 'V3');
		await flush_reads();
		assert.strictEqual(editor_state.current_content, 'a', 'the draft kept');
		assert.isTrue(editor_state.has_conflict);
	});

	test('typing back to an earlier save settles once the newer save fails', async () => {
		editor_state.current_content = 'a';
		assert.isTrue(await editor_state.save_changes());
		editor_state.current_content = 'ab';
		const reply = Promise.withResolvers<Awaited<ReturnType<typeof app.api.diskfile_update>>>();
		app.api.diskfile_update = () => reply.promise;
		const saving = editor_state.save_changes();
		editor_state.current_content = 'a';
		// the first save's broadcast is read before the second save fails
		disk.write(PATH, 'a');
		await flush_reads();
		reply.resolve({ ok: false, error: { code: -32603, message: 'nope' } });

		assert.isFalse(await saving);
		assert.strictEqual(editor_state.save_error, 'nope');
		assert.isNull(editor_state.draft, 'nothing is left unsaved');
		assert.isFalse(editor_state.dirty);

		disk.write(PATH, 'V3');
		await flush_reads();
		assert.strictEqual(editor_state.current_content, 'V3');
		assert.isFalse(editor_state.has_conflict);
	});

	test('a failed save before an earlier one is read back records no disk change', async () => {
		editor_state.current_content = 'a';
		assert.isTrue(await editor_state.save_changes());
		editor_state.current_content = 'ab';
		app.api.diskfile_update = () =>
			Promise.resolve({ ok: false, error: { code: -32603, message: 'nope' } });

		assert.isFalse(await editor_state.save_changes());
		assert.strictEqual(diskfile.content, 'v1', 'not read back yet');
		assert.strictEqual(editor_state.last_seen_disk_content, 'a');
		assert.strictEqual(editor_state.draft?.text, 'ab', 'the draft kept');
		assert.isFalse(editor_state.has_conflict);
	});

	test('a save queued after typing back to the text on disk before the one in flight is written', async () => {
		editor_state.current_content = 'a';
		const release = disk.hold_updates();
		const first = editor_state.save_changes();
		editor_state.current_content = 'v1';
		const second = editor_state.save_changes();
		release();

		assert.isTrue(await first);
		assert.isTrue(await second);
		assert.deepEqual(sent(), [
			['a', content_hash('v1')],
			['v1', content_hash('a')]
		]);
		assert.strictEqual(disk.files.get(PATH), 'v1');
	});

	test.each([
		['a plain save', false],
		['an overwrite', true]
	])(
		'%s queued after typing back is refused for a write landing before it runs',
		async (_label, overwrite) => {
			editor_state.current_content = 'a';
			const release = disk.hold_updates();
			const first = editor_state.save_changes();
			editor_state.current_content = 'v1';
			const second = editor_state.save_changes({ overwrite });
			release();
			assert.isTrue(await first);
			disk.files.set(PATH, 'V3');

			assert.isFalse(await second);
			assert.strictEqual(disk.files.get(PATH), 'V3', 'not written over unseen');
		}
	);

	test.each(['discard_draft', 'clear_unsaved_edits'] as const)(
		'a queued save is dropped by %s, leaving what the one in flight wrote',
		async (give_up) => {
			editor_state.current_content = 'a';
			const release = disk.hold_updates();
			const first = editor_state.save_changes();
			editor_state.current_content = 'ab';
			const second = editor_state.save_changes();
			editor_state[give_up]();
			release();

			assert.isTrue(await first);
			assert.isTrue(await second);
			assert.deepEqual(sent(), [['a', content_hash('v1')]]);
			assert.strictEqual(disk.files.get(PATH), 'a');
		}
	);

	test.each(['reset_view', 'clear_history'] as const)(
		'a queued save of a picked entry is dropped by %s, leaving what the one in flight wrote',
		async (give_up) => {
			disk.write(PATH, 'V2');
			await flush_reads();
			const v1 = editor_state.history.entries.find((entry) => entry.content === 'v1')!;
			editor_state.set_content_from_history(v1.id);
			const release = disk.hold_updates();
			const first = editor_state.save_changes();
			const second = editor_state.save_changes();
			editor_state[give_up]();
			assert.strictEqual(editor_state.current_content, 'V2');
			release();

			assert.isTrue(await first);
			assert.isTrue(await second);
			assert.deepEqual(sent(), [['v1', content_hash('V2')]]);
			assert.strictEqual(disk.files.get(PATH), 'v1');
		}
	);

	test('a queued save of a picked entry is dropped when `reset_view` shows the draft', async () => {
		editor_state.current_content = 'a';
		assert.isTrue(await editor_state.save_changes());
		disk.write(PATH, 'a');
		await flush_reads();
		editor_state.current_content = 'draft';
		const v1 = editor_state.history.entries.find((entry) => entry.content === 'v1')!;
		editor_state.set_content_from_history(v1.id);
		const release = disk.hold_updates();
		const first = editor_state.save_changes();
		const second = editor_state.save_changes();
		editor_state.reset_view();
		assert.strictEqual(editor_state.current_content, 'draft');
		release();

		assert.isTrue(await first);
		assert.isTrue(await second);
		assert.strictEqual(disk.files.get(PATH), 'v1');
		assert.strictEqual(editor_state.draft?.text, 'draft', 'kept, not saved');
	});

	test.each([
		['reset_view', false],
		['reset_view', true],
		['clear_history', false]
	] as const)(
		'a save of a picked entry waiting on a read is dropped by %s (with a draft: %s)',
		async (give_up, with_draft) => {
			disk.write(PATH, 'V2');
			await flush_reads();
			if (with_draft) editor_state.current_content = 'draft';
			const v1 = editor_state.history.entries.find((entry) => entry.content === 'v1')!;
			editor_state.set_content_from_history(v1.id);
			assert.isTrue(await editor_state.save_changes());
			const release_reads = disk.hold_reads();
			// the first save's broadcast
			disk.write(PATH, 'v1');
			const second = editor_state.save_changes();
			assert.isTrue(editor_state.save_pending);
			editor_state[give_up]();
			release_reads();

			assert.isFalse(await second);
			assert.deepEqual(sent(), [['v1', content_hash('V2')]]);
			assert.strictEqual(disk.files.get(PATH), 'v1');
			assert.strictEqual(editor_state.draft?.text, with_draft ? 'draft' : undefined);
		}
	);

	test('a save queued after typing back is still written when `reset_view` shows the same text', async () => {
		editor_state.current_content = 'a';
		const release = disk.hold_updates();
		const first = editor_state.save_changes();
		editor_state.current_content = 'v1';
		const second = editor_state.save_changes();
		editor_state.reset_view();
		release();

		assert.isTrue(await first);
		assert.isTrue(await second);
		assert.strictEqual(disk.files.get(PATH), 'v1');
	});

	test.each(['discard_draft', 'clear_unsaved_edits'] as const)(
		'a save waiting on a read is dropped by %s',
		async (give_up) => {
			editor_state.current_content = 'a';
			assert.isTrue(await editor_state.save_changes());
			editor_state.current_content = 'ab';
			const release_reads = disk.hold_reads();
			// the first save's broadcast
			disk.write(PATH, 'a');
			const second = editor_state.save_changes();
			assert.isTrue(editor_state.save_pending);
			editor_state[give_up]();
			release_reads();

			assert.isFalse(await second);
			assert.deepEqual(sent(), [['a', content_hash('v1')]]);
			assert.strictEqual(disk.files.get(PATH), 'a');
		}
	);

	test.each(['discard_draft', 'clear_unsaved_edits'] as const)(
		'a queued save waiting on a read once the first lands is dropped by %s',
		async (give_up) => {
			editor_state.current_content = 'a';
			const release = disk.hold_updates();
			const first = editor_state.save_changes();
			editor_state.current_content = 'ab';
			const second = editor_state.save_changes();
			const release_reads = disk.hold_reads();
			disk.write(PATH, 'v1');
			release();
			assert.isTrue(await first);
			assert.isTrue(editor_state.save_pending);
			editor_state[give_up]();
			release_reads();

			assert.isFalse(await second);
			assert.deepEqual(sent(), [['a', content_hash('v1')]]);
			assert.strictEqual(disk.files.get(PATH), 'a');
		}
	);

	test('a save queued after typing back to a version read behind the one in flight has nothing to write', async () => {
		editor_state.current_content = 'a';
		// the write lands at once, its reply held
		const { diskfile_update } = app.api;
		const reply = Promise.withResolvers<void>();
		app.api.diskfile_update = async (input) => {
			const result = await diskfile_update(input);
			await reply.promise;
			return result;
		};
		const first = editor_state.save_changes();
		await flush_reads();
		disk.write(PATH, 'V3');
		await flush_reads();
		editor_state.current_content = 'V3';
		const second = editor_state.save_changes();
		reply.resolve();

		assert.isTrue(await first);
		assert.isTrue(await second);
		assert.deepEqual(sent(), [['a', content_hash('v1')]]);
		assert.strictEqual(disk.files.get(PATH), 'V3');
	});

	test('a save asked for after the queued one was dropped is written', async () => {
		editor_state.current_content = 'a';
		const release = disk.hold_updates();
		const first = editor_state.save_changes();
		editor_state.current_content = 'ab';
		const second = editor_state.save_changes();
		editor_state.discard_draft();
		editor_state.current_content = 'abc';
		const third = editor_state.save_changes();
		release();

		assert.isTrue(await first);
		assert.isTrue(await second);
		assert.isTrue(await third);
		assert.deepEqual(sent(), [
			['a', content_hash('v1')],
			['abc', content_hash('a')]
		]);
		assert.strictEqual(disk.files.get(PATH), 'abc');
	});

	test("our own save's broadcast raises no conflict and keeps the base", async () => {
		editor_state.current_content = 'mine';
		assert.isTrue(await editor_state.save_changes());
		editor_state.current_content = 'mine, more';

		// the filer reports our own save, and the re-read lands
		disk.write(PATH, 'mine');
		await flush_reads();

		assert.isFalse(editor_state.has_conflict);
		assert.strictEqual(diskfile.content_hash, content_hash('mine'));
		assert.isTrue(await editor_state.save_changes());
		assert.deepEqual(sent().at(-1), ['mine, more', content_hash('mine')]);
	});

	test('an overwrite is checked against the disk version shown', async () => {
		editor_state.current_content = 'mine';
		disk.write(PATH, 'theirs');
		await flush_reads();
		assert.isTrue(editor_state.has_conflict);

		assert.isTrue(await editor_state.save_changes({ overwrite: true }));
		assert.deepEqual(sent(), [['mine', content_hash('theirs')]]);
		assert.strictEqual(disk.files.get(PATH), 'mine');
		assert.isFalse(editor_state.has_conflict);
	});

	test('an overwrite after a failed read writes over whatever is there', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		editor_state.current_content = 'mine';
		disk.fail_reads(1, 'socket closed');
		disk.write(PATH, 'theirs');
		await flush_reads();
		assert.strictEqual(diskfile.content_error, 'socket closed');
		assert.strictEqual(diskfile.content, 'v1', 'what was shown may not be on disk');

		assert.isTrue(await editor_state.save_changes({ overwrite: true }));
		assert.deepEqual(sent(), [['mine', undefined]]);
		assert.strictEqual(disk.files.get(PATH), 'mine');
	});

	test('an overwrite is of the version shown when asked, even as a newer one is read meanwhile', async () => {
		editor_state.current_content = 'mine';
		disk.write(PATH, 'V2');
		await flush_reads();
		assert.isTrue(editor_state.has_conflict);

		// V3 reported, its read in flight, when the user overwrites V2
		const release = disk.hold_reads();
		disk.write(PATH, 'V3');
		const saving = editor_state.save_changes({ overwrite: true });
		release();

		assert.isFalse(await saving);
		assert.deepEqual(sent(), [['mine', content_hash('V2')]]);
		assert.strictEqual(disk.files.get(PATH), 'V3', 'not written over unseen');
		assert.strictEqual(diskfile.content, 'V3');
		assert.strictEqual(editor_state.current_content, 'mine', 'the draft kept');
		assert.isTrue(editor_state.has_conflict);
		assert.strictEqual(editor_state.save_error, SAVE_ERROR_CHANGED_AGAIN);
	});

	test("a refused overwrite's error clears once the disk settles on the draft, and only that error", async () => {
		editor_state.current_content = 'mine';
		disk.write(PATH, 'V2');
		await flush_reads();
		disk.files.set(PATH, 'V3');
		assert.isFalse(await editor_state.save_changes({ overwrite: true }));
		assert.strictEqual(editor_state.save_error, SAVE_ERROR_CHANGED_AGAIN);

		// another tool writes the draft's text: nothing left to overwrite
		disk.write(PATH, 'mine');
		await flush_reads();
		assert.isFalse(editor_state.has_conflict);
		assert.isNull(editor_state.save_error);

		// any other error stays when the disk settles
		editor_state.current_content = 'mine, more';
		editor_state.save_error = 'disk full';
		disk.write(PATH, 'mine, more');
		await flush_reads();
		assert.strictEqual(editor_state.save_error, 'disk full');
	});

	test('an overwrite asked for after a failed read stays unchecked though a read lands meanwhile', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		editor_state.current_content = 'mine';
		disk.fail_reads(1, 'socket closed');
		disk.write(PATH, 'V2');
		await flush_reads();
		assert.strictEqual(diskfile.content_error, 'socket closed');

		const release = disk.hold_reads();
		disk.write(PATH, 'V3');
		const saving = editor_state.save_changes({ overwrite: true });
		release();

		// forced, as asked: no version could be trusted as shown when it was
		assert.isTrue(await saving);
		assert.deepEqual(sent(), [['mine', undefined]]);
		assert.strictEqual(disk.files.get(PATH), 'mine');
	});

	test('an overwrite of a deleted file is refused when the file is back before it runs', async () => {
		editor_state.current_content = 'mine';
		const release = disk.hold_reads();
		disk.write(PATH, 'V2');
		await flush_reads();
		app.diskfiles.remove_by_path(PATH);
		assert.isTrue(diskfile.deleted_on_disk);
		const saving = editor_state.save_changes({ overwrite: true });
		assert.isTrue(editor_state.save_pending);
		disk.write(PATH, 'V3', 'add');
		assert.isFalse(diskfile.deleted_on_disk);
		release();

		assert.isFalse(await saving);
		assert.strictEqual(disk.files.get(PATH), 'V3', 'not written over unseen');
		assert.isTrue(editor_state.has_conflict);
		assert.strictEqual(editor_state.save_error, SAVE_ERROR_CHANGED_AGAIN);
	});

	test('an overwrite of a deleted file is refused when the file is back, though its last read had failed', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		editor_state.current_content = 'mine';
		disk.fail_reads(1, 'cannot read');
		disk.write(PATH, 'V2');
		await flush_reads();
		assert.isNotNull(diskfile.content_error);
		const release = disk.hold_reads();
		disk.write(PATH, 'V2b');
		await flush_reads();
		app.diskfiles.remove_by_path(PATH);
		assert.isTrue(diskfile.deleted_on_disk);
		assert.isNotNull(diskfile.content_error, 'a delete keeps the error');
		const saving = editor_state.save_changes({ overwrite: true });
		assert.isTrue(editor_state.save_pending);
		disk.write(PATH, 'V3', 'add');
		release();

		assert.isFalse(await saving);
		assert.strictEqual(disk.files.get(PATH), 'V3', 'not written over unseen');
		assert.strictEqual(editor_state.draft?.text, 'mine', 'the draft kept');
		assert.isTrue(editor_state.has_conflict);
		assert.strictEqual(editor_state.save_error, SAVE_ERROR_CHANGED_AGAIN);
	});

	/**
	 * Saves `mine` over the deleted file, recreating it, then edits to `mine 2`
	 * while the read back of its hash is held.
	 *
	 * @returns the release of the reads
	 */
	const recreate_unread = async (): Promise<() => void> => {
		editor_state.current_content = 'mine';
		disk.files.delete(PATH);
		app.diskfiles.remove_by_path(PATH);
		const release = disk.hold_reads();
		assert.isTrue(await editor_state.save_changes());
		assert.isNull(editor_state.last_seen_disk_hash, 'no hash until it is read back');
		editor_state.current_content = 'mine 2';
		return release;
	};

	test.each([
		['deleted again', true],
		['still there', false]
	])(
		'an overwrite of a recreated file not read back, %s when asked, is refused for a newer version',
		async (_label, deleted) => {
			const release = await recreate_unread();
			if (deleted) {
				disk.files.delete(PATH);
				app.diskfiles.remove_by_path(PATH);
			}
			assert.strictEqual(diskfile.deleted_on_disk, deleted);
			const saving = editor_state.save_changes({ overwrite: true });
			assert.isTrue(editor_state.save_pending);
			disk.write(PATH, 'V3', deleted ? 'add' : 'change');
			release();

			assert.isFalse(await saving);
			assert.strictEqual(disk.files.get(PATH), 'V3', 'not written over unseen');
			assert.deepEqual(sent(), []);
			assert.strictEqual(editor_state.draft?.text, 'mine 2', 'the draft kept');
			assert.isTrue(editor_state.has_conflict);
			assert.strictEqual(editor_state.save_error, SAVE_ERROR_CHANGED_AGAIN);
		}
	);

	test('an overwrite of a recreated file is checked against the hash read back meanwhile', async () => {
		const release = await recreate_unread();
		const saving = editor_state.save_changes({ overwrite: true });
		release();

		assert.isTrue(await saving);
		assert.deepEqual(sent(), [['mine 2', content_hash('mine')]]);
	});

	test('an overwrite of a recreated file is refused when it cannot be read back', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		const release = await recreate_unread();
		const saving = editor_state.save_changes({ overwrite: true });
		disk.files.set(PATH, 'V3');
		// the read back, and the save's retry
		disk.fail_reads(2, 'socket closed');
		release();

		assert.isFalse(await saving);
		assert.strictEqual(disk.files.get(PATH), 'V3', 'not written over unseen');
		assert.strictEqual(
			editor_state.save_error,
			"not saved — couldn't check the file on disk: socket closed"
		);

		// asked for after the failure, it's forced
		assert.isTrue(await editor_state.save_changes({ overwrite: true }));
		assert.deepEqual(sent(), [['mine 2', undefined]]);
	});

	test('an overwrite of a recreated file recreates it again when a newer version is deleted before it runs', async () => {
		const release = await recreate_unread();
		const reply = Promise.withResolvers<Awaited<ReturnType<typeof app.api.diskfile_rename>>>();
		app.api.diskfile_rename = () => reply.promise;
		const renaming = app.diskfiles.rename(PATH, 'b.txt');
		const saving = editor_state.save_changes({ overwrite: true });
		disk.write(PATH, 'V3');
		release();
		await flush_reads();
		assert.strictEqual(editor_state.last_seen_disk_content, 'V3');
		disk.files.delete(PATH);
		app.diskfiles.remove_by_path(PATH);
		// the delete is held until the rename settles
		reply.resolve({ ok: false, error: { code: -32603, message: 'nope' } });
		await renaming;

		assert.isTrue(await saving);
		assert.strictEqual(disk.files.get(PATH), 'mine 2');
		assert.deepEqual(sent(), [], 'an exclusive create, not an update');
		assert.isNull(editor_state.save_error);
	});

	test('a save dropped while it retries a failed read leaves no error', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		editor_state.current_content = 'mine';
		disk.fail_reads(1, 'socket closed');
		disk.write(PATH, 'V2');
		await flush_reads();
		const release = disk.hold_reads();
		const saving = editor_state.save_changes();
		assert.isTrue(editor_state.save_pending);
		await flush_reads();
		editor_state.discard_draft();
		disk.fail_reads(1, 'socket closed');
		release();

		assert.isFalse(await saving);
		assert.isFalse(editor_state.dirty);
		assert.isNull(editor_state.save_error);
	});

	test('a save after a failed read says when the file is gone', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		editor_state.current_content = 'mine';
		disk.fail_reads(1, 'socket closed');
		disk.write(PATH, 'V2');
		await flush_reads();
		disk.files.delete(PATH);

		assert.isFalse(await editor_state.save_changes());
		assert.strictEqual(editor_state.save_error, SAVE_ERROR_DELETED_ON_DISK);
		assert.deepEqual(sent(), [], 'nothing sent');
	});

	test('a recreate is an exclusive create, then read back for its base', async () => {
		editor_state.current_content = 'mine';
		disk.files.delete(PATH);
		app.diskfiles.remove_by_path(PATH);
		assert.isTrue(diskfile.deleted_on_disk);

		assert.isTrue(await editor_state.save_changes());
		assert.deepEqual(sent(), [], 'no update');
		assert.deepEqual(disk.creates, [{ path: PATH, content: 'mine' }]);
		assert.strictEqual(disk.files.get(PATH), 'mine');
		await flush_reads();
		assert.strictEqual(editor_state.last_seen_disk_hash, content_hash('mine'));

		// so the next save is checked against it
		editor_state.current_content = 'mine 2';
		assert.isTrue(await editor_state.save_changes());
		assert.deepEqual(sent(), [['mine 2', content_hash('mine')]]);
	});

	test('content that came without a read is saved unchecked, until a read brings its hash', async () => {
		const other = app.diskfiles.add({ path: OTHER, source_dir: SOURCE_DIR, content: 'seeded' });
		const other_state = app.diskfiles.get_editor_state(other);
		assert.isNull(other.content_hash);
		assert.isNull(other_state.last_seen_disk_hash);

		// a read of the same text brings the hash, and changes nothing else
		disk.write(OTHER, 'seeded');
		await flush_reads();
		assert.strictEqual(other_state.last_seen_disk_hash, content_hash('seeded'));
		assert.isFalse(other_state.has_history);

		const unread = app.diskfiles.add({
			path: parse_or_throw(DiskfilePath, '/w/c.txt'),
			source_dir: SOURCE_DIR,
			content: 'seeded'
		});
		const unread_state = app.diskfiles.get_editor_state(unread);
		unread_state.current_content = 'x';
		assert.isTrue(await unread_state.save_changes());
		assert.deepEqual(sent(), [['x', undefined]]);
	});

	test('a file not held drops its hash with its content', async () => {
		const other = await disk.load(OTHER, 'q');
		assert.strictEqual(other.content_hash, content_hash('q'));
		disk.write(OTHER, 'r');
		assert.isNull(other.content);
		assert.isNull(other.content_hash);
	});
});

describe('a write the frontend has not heard of', () => {
	/**
	 * Starts a save of `draft` and, before the backend compares, writes
	 * `theirs` to the disk without the filer reporting it — the window only
	 * the backend can see.
	 */
	const save_over_unreported_write = (
		draft: string,
		theirs: string | null | undefined
	): Promise<boolean> => {
		editor_state.current_content = draft;
		const release = disk.hold_updates();
		const saving = editor_state.save_changes();
		if (theirs === undefined) {
			disk.files.delete(PATH);
		} else {
			disk.files.set(PATH, theirs);
		}
		release();
		return saving;
	};

	test('refuses the save, reads the file again, and shows the conflict', async () => {
		const saving = save_over_unreported_write('mine', 'theirs');
		assert.isFalse(await saving);

		assert.strictEqual(disk.files.get(PATH), 'theirs', 'nothing written');
		assert.deepEqual(sent(), [['mine', content_hash('v1')]]);
		assert.strictEqual(diskfile.content, 'theirs', 'read again');
		assert.strictEqual(editor_state.current_content, 'mine', 'the draft kept');
		assert.isTrue(editor_state.has_unsaved_edits);
		assert.isTrue(editor_state.has_conflict);
		assert.isNull(editor_state.save_error, 'the conflict notice says why');
		assert.isFalse(editor_state.save_pending);
		assert.isFalse(editor_state.saving);
		assert.strictEqual(editor_state.last_seen_disk_hash, content_hash('theirs'));
		assert.ok(
			editor_state.history.entries.some(
				(entry) => entry.is_disk_change && entry.content === 'theirs'
			)
		);

		// a plain save stays paused; an overwrite writes, over what it has seen
		assert.isFalse(await editor_state.save_changes());
		assert.strictEqual(disk.updates.length, 1);
		assert.isTrue(await editor_state.save_changes({ overwrite: true }));
		assert.strictEqual(disk.files.get(PATH), 'mine');
	});

	test('waits for the re-read before it settles', async () => {
		editor_state.current_content = 'mine';
		const release_update = disk.hold_updates();
		const saving = editor_state.save_changes();
		disk.files.set(PATH, 'theirs');
		const release_read = disk.hold_reads();
		release_update();
		await flush_reads();
		assert.isTrue(editor_state.save_pending, 'busy while the file is read again');
		assert.isFalse(editor_state.has_conflict);

		release_read();
		assert.isFalse(await saving);
		assert.isFalse(editor_state.save_pending);
		assert.isTrue(editor_state.has_conflict);
	});

	test.each([
		['lands', false],
		['fails', true]
	])('a refused save discarded before its re-read %s leaves no error', async (_label, fails) => {
		if (fails) expect_logged_error('[diskfiles] reading /w/a.txt failed');
		const release_read = disk.hold_reads();
		const saving = save_over_unreported_write('mine', 'theirs');
		await flush_reads();
		assert.isTrue(editor_state.save_pending);
		editor_state.discard_draft();
		if (fails) disk.fail_reads(1, 'socket closed');
		release_read();

		assert.isFalse(await saving);
		assert.isFalse(editor_state.dirty);
		assert.isNull(editor_state.save_error);
	});

	test.each(['discard_draft', 'clear_unsaved_edits'] as const)(
		'a save given up by %s before it is refused leaves no error',
		async (give_up) => {
			editor_state.current_content = 'mine';
			const release = disk.hold_updates();
			const saving = editor_state.save_changes();
			disk.files.set(PATH, 'theirs');
			editor_state[give_up]();
			release();

			assert.isFalse(await saving);
			assert.strictEqual(editor_state.current_content, 'theirs');
			assert.isFalse(editor_state.dirty);
			assert.isNull(editor_state.save_error);
		}
	);

	test.each(['discard_draft', 'clear_unsaved_edits'] as const)(
		'a save given up by %s before it fails leaves no error',
		async (give_up) => {
			editor_state.current_content = 'mine';
			const reply = Promise.withResolvers<Awaited<ReturnType<typeof app.api.diskfile_update>>>();
			app.api.diskfile_update = () => reply.promise;
			const saving = editor_state.save_changes();
			editor_state[give_up]();
			reply.resolve({ ok: false, error: { code: -32603, message: 'nope' } });

			assert.isFalse(await saving);
			assert.isFalse(editor_state.dirty);
			assert.isNull(editor_state.save_error);
		}
	);

	test.each(['discard_draft', 'clear_unsaved_edits'] as const)(
		'a new edit saved behind one given up by %s says why it was not written when that one fails',
		async (give_up) => {
			editor_state.current_content = 'mine';
			const reply = Promise.withResolvers<Awaited<ReturnType<typeof app.api.diskfile_update>>>();
			app.api.diskfile_update = () => reply.promise;
			const first = editor_state.save_changes();
			editor_state[give_up]();
			editor_state.current_content = 'second';
			const second = editor_state.save_changes();
			reply.resolve({ ok: false, error: { code: -32603, message: 'nope' } });

			assert.isFalse(await first);
			assert.isFalse(await second);
			assert.strictEqual(editor_state.draft?.text, 'second');
			assert.strictEqual(editor_state.save_error, 'nope');
		}
	);

	test('says so when the re-read fails, keeping the draft', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		disk.fail_reads(1, 'socket closed');
		assert.isFalse(await save_over_unreported_write('mine', 'theirs'));

		assert.strictEqual(
			editor_state.save_error,
			'not saved — the file changed on disk, and reading it again failed: socket closed'
		);
		assert.strictEqual(editor_state.current_content, 'mine');
		assert.strictEqual(diskfile.content, 'v1', 'the old content kept');
		assert.strictEqual(disk.files.get(PATH), 'theirs');
	});

	test('a file gone from disk is a change too, and said to be deleted', async () => {
		allow_logged_error(
			'[diskfiles] reading /w/a.txt failed: failed to read file: No such file or directory',
			"the test's fake disk has no such file, so the read its cell starts fails"
		);
		assert.isFalse(await save_over_unreported_write('mine', undefined));

		assert.isFalse(disk.files.has(PATH), 'not recreated');
		assert.strictEqual(diskfile.content_error_reason, 'path_not_found');
		assert.strictEqual(editor_state.save_error, SAVE_ERROR_DELETED_ON_DISK);
		assert.strictEqual(editor_state.current_content, 'mine');
	});

	test('says the save failed when the file read again is no longer text', async () => {
		assert.isFalse(await save_over_unreported_write('mine', null));

		assert.strictEqual(
			editor_state.save_error,
			"not saved — content not loaded — the file isn't UTF-8 text"
		);
		assert.strictEqual(disk.files.get(PATH), null, 'nothing written');
	});

	test('an overwrite of the conflict shown is refused for a newer write, which then shows', async () => {
		editor_state.current_content = 'mine';
		disk.write(PATH, 'V2');
		await flush_reads();
		assert.isTrue(editor_state.has_conflict);
		editor_state.set_showing_disk(true);

		// V3 lands before its filer event, then the user overwrites V2
		disk.files.set(PATH, 'V3');
		assert.isFalse(await editor_state.save_changes({ overwrite: true }));

		assert.strictEqual(disk.files.get(PATH), 'V3', 'nothing written');
		assert.deepEqual(sent(), [['mine', content_hash('V2')]]);
		assert.strictEqual(diskfile.content, 'V3', 'read again');
		assert.strictEqual(editor_state.current_content, 'mine', 'the draft kept');
		assert.isTrue(editor_state.has_conflict, 'a new conflict, over V3');
		assert.strictEqual(editor_state.save_error, SAVE_ERROR_CHANGED_AGAIN);
		assert.ok(
			editor_state.history.entries.some((entry) => entry.is_disk_change && entry.content === 'V3')
		);

		// overwriting the version now shown writes
		assert.isTrue(await editor_state.save_changes({ overwrite: true }));
		assert.isNull(editor_state.save_error);
		assert.deepEqual(sent().at(-1), ['mine', content_hash('V3')]);
		assert.strictEqual(disk.files.get(PATH), 'mine');
	});

	test('counts as saved when the disk now holds what was being saved', async () => {
		assert.isTrue(await save_over_unreported_write('mine', 'mine'));

		assert.strictEqual(disk.updates.length, 1, 'written by someone else, not again');
		assert.strictEqual(diskfile.content, 'mine');
		assert.isFalse(editor_state.has_conflict);
		assert.isFalse(editor_state.has_unsaved_edits);
		assert.isNull(editor_state.save_error);
	});

	test('a save queued behind the refused one is not sent', async () => {
		editor_state.current_content = 'mine';
		const release = disk.hold_updates();
		const first = editor_state.save_changes();
		editor_state.current_content = 'mine, more';
		const second = editor_state.save_changes();
		disk.files.set(PATH, 'theirs');
		release();

		assert.isFalse(await first);
		assert.isFalse(await second);
		assert.strictEqual(disk.updates.length, 1);
		assert.isTrue(editor_state.has_conflict);
	});
});
