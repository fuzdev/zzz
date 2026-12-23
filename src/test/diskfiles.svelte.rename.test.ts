// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, beforeEach, describe, assert } from 'vitest';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';
import { expect_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';

import { SAVE_ERROR_CHANGED_AGAIN } from '#lib/diskfile_editor_state.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { Frontend } from '#lib/frontend.svelte.ts';
import type { Diskfile } from '#lib/diskfile.svelte.ts';
import type { DiskfilePart } from '#lib/part.svelte.ts';

import {
	content_hash,
	flush_reads,
	install_fake_disk,
	open_file_tab,
	type FakeDisk
} from './diskfile_test_helpers.ts';
import { type ApiResult } from './api_test_helpers.ts';

/**
 * A rename moves everything here that follows a file — its cell, draft,
 * tab, history, and parts — whichever arrives first, the daemon's reply or
 * the filer's delete and add, and nothing reads the file as deleted.
 */

const at = (path: string): DiskfilePath => parse_or_throw(DiskfilePath, path);
const A = at('/w/a.txt');
const B = at('/w/b.txt');
const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');

type RenameReply = ApiResult<'diskfile_rename'>;

let app: Frontend;
let disk: FakeDisk;
let diskfile: Diskfile;
let reply: PromiseWithResolvers<RenameReply>;
let calls: Array<{ path: string; name: string }>;

beforeEach(async () => {
	app = new Frontend();
	disk = install_fake_disk(app, SOURCE_DIR);
	diskfile = await disk.load(A, 'text');
	calls = [];
	reply = Promise.withResolvers<RenameReply>();
	app.api.diskfile_rename = (input) => {
		calls.push(input);
		return reply.promise;
	};
});

/** The daemon's reply for `pairs`, the bytes moved on the fake disk as the daemon moves them. */
const moved = (...pairs: Array<[DiskfilePath, DiskfilePath]>): RenameReply => {
	for (const [path, new_path] of pairs) disk.move(path, new_path);
	return { ok: true, value: { renamed: pairs.map(([path, new_path]) => ({ path, new_path })) } };
};

/** A tab on the file with a draft in it, and a turn's part referencing it. */
const open_with_draft = (): { draft_id: string; part: DiskfilePart } => {
	app.diskfiles.select(A, true);
	app.diskfiles.get_editor_state(diskfile).current_content = 'edited';
	const draft = app.diskfiles.drafts.get(A);
	assert.ok(draft);
	const part = app.parts.add({ type: 'diskfile', path: A }) as DiskfilePart;
	return { draft_id: draft.id, part };
};

const assert_followed = (draft_id: string, part: DiskfilePart): void => {
	const { diskfiles } = app;
	assert.strictEqual(diskfiles.peek(B), diskfile, 'the same cell');
	assert.isUndefined(diskfiles.peek(A));
	assert.strictEqual(diskfile.path, B);
	assert.isFalse(diskfile.deleted_on_disk, 'never read as deleted');
	assert.strictEqual(diskfiles.drafts.get(B)?.id, draft_id, 'the same draft');
	assert.strictEqual(diskfiles.drafts.get(B)?.text, 'edited');
	assert.isFalse(diskfiles.drafts.has(A));
	assert.strictEqual(diskfiles.app.editor.active_group.selected_path, B);
	assert.isFalse(diskfiles.app.editor.active_group.by_path.has(A));
	assert.strictEqual(diskfiles.find_editor_state(B)?.current_content, 'edited');
	assert.strictEqual(part.path, B);
	assert.ok(diskfiles.index.get(B), 'its record at the new path');
	assert.isUndefined(diskfiles.index.get(A));
};

describe('Diskfiles.rename', () => {
	test('the reply first, then the filer: everything follows', async () => {
		const { draft_id, part } = open_with_draft();
		const renaming = app.diskfiles.rename(A, 'b.txt');
		assert.deepEqual(calls, [{ path: A, name: 'b.txt' }]);

		reply.resolve(moved([A, B]));
		const result = await renaming;
		assert.deepEqual(result, { ok: true, value: { path: B } });
		assert_followed(draft_id, part);

		// the filer's late delete and add change nothing
		app.diskfiles.remove_by_path(A);
		app.diskfiles.upsert(disk.disknode(B));
		await flush_reads();
		assert_followed(draft_id, part);
	});

	test("the file's tab keeps its compare", async () => {
		const tab = open_file_tab(app, A);
		app.intents.file_compare_set({ tab: tab.address, base: 'disk' });
		const renaming = app.diskfiles.rename(A, 'b.txt');
		reply.resolve(moved([A, B]));
		await renaming;
		assert.strictEqual(app.editor.active_group.get({ kind: 'file', path: B }), tab);
		assert.strictEqual(tab.compare_base, 'disk');
	});

	test('the filer first, in either order: nothing reads as deleted', async () => {
		for (const delete_first of [true, false]) {
			app = new Frontend();
			disk = install_fake_disk(app, SOURCE_DIR);
			diskfile = await disk.load(A, 'text');
			reply = Promise.withResolvers<RenameReply>();
			app.api.diskfile_rename = () => reply.promise;
			const { draft_id, part } = open_with_draft();

			const renaming = app.diskfiles.rename(A, 'b.txt');
			if (delete_first) app.diskfiles.remove_by_path(A);
			app.diskfiles.upsert(disk.disknode(B));
			if (!delete_first) app.diskfiles.remove_by_path(A);
			assert.isFalse(diskfile.deleted_on_disk, `pending, delete_first: ${delete_first}`);

			reply.resolve(moved([A, B]));
			await renaming;
			assert_followed(draft_id, part);
		}
	});

	test('a failed rename moves nothing, and applies a delete reported meanwhile', async () => {
		const { draft_id } = open_with_draft();
		const renaming = app.diskfiles.rename(A, 'b.txt');
		app.diskfiles.remove_by_path(A); // deleted on disk by someone else meanwhile
		reply.resolve({
			ok: false,
			error: { code: -32603, message: 'failed', data: { reason: 'path_not_found' } }
		});
		const result = await renaming;
		assert.isFalse(result.ok);
		assert.strictEqual(app.diskfiles.peek(A), diskfile);
		assert.isTrue(diskfile.deleted_on_disk, 'the delete applied');
		assert.strictEqual(app.diskfiles.drafts.get(A)?.id, draft_id);
		assert.strictEqual(app.editor.active_group.selected_path, A);
	});

	test('a failed rename keeps a file reported back after a delete meanwhile', async () => {
		app.diskfiles.select(A, true);
		const C = at('/w/c.txt'); // a file with no cell
		app.diskfiles.upsert(disk.disknode(C));
		for (const path of [A, C]) {
			reply = Promise.withResolvers<RenameReply>();
			const renaming = app.diskfiles.rename(path, 'b.txt');
			app.diskfiles.remove_by_path(path);
			app.diskfiles.upsert(disk.disknode(path));
			reply.resolve({ ok: false, error: { code: -32603, message: 'failed' } });
			assert.isFalse((await renaming).ok);
			assert.isTrue(app.diskfiles.index.has(path), path);
		}
		assert.isFalse(diskfile.deleted_on_disk);
	});

	test('a file renamed onto a path found absent forgets the answer', async () => {
		const release = app.diskfiles.hold(B);
		await app.diskfiles.check_absent(B);
		assert.isTrue(app.diskfiles.absent.has(B));
		const renaming = app.diskfiles.rename(A, 'b.txt');
		reply.resolve(moved([A, B]));
		assert.isTrue((await renaming).ok);
		assert.strictEqual(app.diskfiles.peek(B), diskfile);
		assert.isFalse(app.diskfiles.absent.has(B));
		release();
	});

	test("a sidecar's tab moves with its audio", async () => {
		const audio = at('/w/rec.webm');
		const sidecar = at('/w/rec.webm.m.transcript.json');
		const renamed_audio = at('/w/talk.webm');
		const renamed_sidecar = at('/w/talk.webm.m.transcript.json');
		await disk.load(audio, null);
		await disk.load(sidecar, '{}');
		app.diskfiles.select(sidecar, true);

		const renaming = app.diskfiles.rename(audio, 'talk.webm');
		reply.resolve(moved([audio, renamed_audio], [sidecar, renamed_sidecar]));
		assert.isTrue((await renaming).ok);
		assert.strictEqual(app.editor.active_group.selected_path, renamed_sidecar);
		assert.isFalse(app.editor.active_group.by_path.has(sidecar));
	});

	test('the file_rename intent renames, and lands in the recent intents', async () => {
		app.diskfiles.select(A, true);
		const renaming = app.intents.file_rename({ path: A, name: 'b.txt' });
		reply.resolve(moved([A, B]));
		const result = await renaming;
		assert.isTrue(result.ok);
		assert.strictEqual(app.editor.active_group.selected_path, B);
		const refused = await app.intents.file_rename({ path: B, name: 'b.txt' });
		assert.isFalse(refused.ok);
		assert.deepEqual(
			app.recent_intents.entries
				.filter((entry) => entry.method === 'file_rename')
				.map((entry) => entry.outcome),
			['applied', 'failed']
		);
	});

	test('a file with no cell, its delete first: its record moves, none left behind', async () => {
		const C = at('/w/c.txt');
		const D = at('/w/d.txt');
		app.diskfiles.upsert(disk.disknode(C));
		assert.isUndefined(app.diskfiles.peek(C));
		const renaming = app.diskfiles.rename(C, 'd.txt');
		app.diskfiles.remove_by_path(C);
		reply.resolve(moved([C, D]));
		assert.isTrue((await renaming).ok);
		assert.isUndefined(app.diskfiles.index.get(C), 'no ghost at the old path');
		assert.ok(app.diskfiles.index.get(D));
	});

	test('a save during the rename waits, then writes at the new path', async () => {
		app.diskfiles.select(A, true);
		const editor_state = app.diskfiles.get_editor_state(diskfile);
		editor_state.current_content = 'edited';
		const renaming = app.diskfiles.rename(A, 'b.txt');
		const saving = editor_state.save_changes();
		await flush_reads();
		assert.deepEqual(disk.updates, [], 'nothing written to the name being left');
		reply.resolve(moved([A, B]));
		await renaming;
		await saving;
		assert.deepEqual(
			disk.updates.map((u) => u.path),
			[B]
		);
	});

	test.each([
		['that succeeds', true],
		['that fails', false]
	])(
		'an overwrite during a rename %s is of the version shown when asked',
		async (_label, succeeds) => {
			app.diskfiles.select(A, true);
			const editor_state = app.diskfiles.get_editor_state(diskfile);
			editor_state.current_content = 'mine';
			disk.write(A, 'V2');
			await flush_reads();
			assert.isTrue(editor_state.has_conflict);

			const renaming = app.diskfiles.rename(A, 'b.txt');
			const saving = editor_state.save_changes({ overwrite: true });
			// V3 is read while the overwrite waits
			disk.write(A, 'V3');
			await flush_reads();
			assert.strictEqual(diskfile.content, 'V3');
			reply.resolve(
				succeeds ? moved([A, B]) : { ok: false, error: { code: -32603, message: 'nope' } }
			);
			assert.strictEqual((await renaming).ok, succeeds);

			assert.isFalse(await saving);
			const path = succeeds ? B : A;
			assert.deepEqual(disk.updates, [
				{ path, content: 'mine', expected_hash: content_hash('V2') }
			]);
			assert.strictEqual(disk.files.get(path), 'V3', 'not written over unseen');
			assert.strictEqual(editor_state.current_content, 'mine', 'the draft kept');
			assert.isTrue(editor_state.has_conflict);
			assert.strictEqual(editor_state.save_error, SAVE_ERROR_CHANGED_AGAIN);
		}
	);

	test('an overwrite asked for after a failed read stays unchecked through a rename', async () => {
		expect_logged_error('[diskfiles] reading /w/a.txt failed');
		app.diskfiles.select(A, true);
		const editor_state = app.diskfiles.get_editor_state(diskfile);
		editor_state.current_content = 'mine';
		disk.fail_reads(1, 'socket closed');
		disk.write(A, 'V2');
		await flush_reads();
		assert.strictEqual(diskfile.content_error, 'socket closed');

		const renaming = app.diskfiles.rename(A, 'b.txt');
		const saving = editor_state.save_changes({ overwrite: true });
		disk.write(A, 'V3');
		await flush_reads();
		assert.isNull(diskfile.content_error);
		reply.resolve(moved([A, B]));
		await renaming;

		assert.isTrue(await saving);
		assert.deepEqual(
			disk.updates.map((u) => [u.path, u.expected_hash]),
			[[B, undefined]]
		);
		assert.strictEqual(disk.files.get(B), 'mine');
	});

	test.each(['discard_draft', 'clear_unsaved_edits'] as const)(
		'a save waiting on a rename is dropped by %s',
		async (give_up) => {
			app.diskfiles.select(A, true);
			const editor_state = app.diskfiles.get_editor_state(diskfile);
			editor_state.current_content = 'a';
			assert.isTrue(await editor_state.save_changes());
			editor_state.current_content = 'ab';

			const renaming = app.diskfiles.rename(A, 'b.txt');
			const saving = editor_state.save_changes();
			editor_state[give_up]();
			reply.resolve(moved([A, B]));
			await renaming;

			assert.isFalse(await saving);
			assert.deepEqual(
				disk.updates.map((u) => u.content),
				['a']
			);
			assert.strictEqual(disk.files.get(B), 'a');
		}
	);

	test("a sidecar's early delete doesn't flag it deleted", async () => {
		const audio = at('/w/rec.webm');
		const sidecar = at('/w/rec.webm.m.transcript.json');
		await disk.load(audio, null);
		const sidecar_file = await disk.load(sidecar, '{}');
		app.diskfiles.select(sidecar, true);
		const renaming = app.diskfiles.rename(audio, 'talk.webm');
		app.diskfiles.remove_by_path(sidecar);
		assert.isFalse(sidecar_file.deleted_on_disk);
		reply.resolve(
			moved([audio, at('/w/talk.webm')], [sidecar, at('/w/talk.webm.m.transcript.json')])
		);
		await renaming;
		assert.isFalse(sidecar_file.deleted_on_disk);
		assert.strictEqual(sidecar_file.path, '/w/talk.webm.m.transcript.json');
	});

	test("an audio file's rename is refused while its sidecar's own is in flight", async () => {
		const audio = at('/w/rec.webm');
		const sidecar = at('/w/rec.webm.m.transcript.json');
		app.diskfiles.upsert(disk.disknode(audio));
		app.diskfiles.upsert(disk.disknode(sidecar));

		const renaming = app.diskfiles.rename(sidecar, 'x.json');
		const refused = await Promise.race([
			app.diskfiles.rename(audio, 'talk.webm'),
			flush_reads().then(() => null)
		]);
		assert.ok(refused && !refused.ok, 'refused without asking the daemon');
		assert.strictEqual(refused.error.code, JSONRPC_ERROR_CODES.conflict);
		assert.deepEqual(calls, [{ path: sidecar, name: 'x.json' }]);

		// the sidecar's entry is still its own rename's
		assert.isNotNull(app.diskfiles.pending_rename(sidecar));
		assert.isNull(app.diskfiles.pending_rename(audio));
		app.diskfiles.remove_by_path(sidecar);
		app.diskfiles.upsert(disk.disknode(sidecar));
		reply.resolve({ ok: false, error: { code: -32603, message: 'failed' } });
		assert.isFalse((await renaming).ok);
		assert.isTrue(app.diskfiles.index.has(sidecar), 'reported back, so kept');
		assert.isNull(app.diskfiles.pending_rename(sidecar));
	});

	test("an audio file's rename is refused while its sidecar is saving", async () => {
		const audio = at('/w/rec.webm');
		const sidecar = at('/w/rec.webm.m.transcript.json');
		await disk.load(audio, null);
		const sidecar_file = await disk.load(sidecar, 'v1');
		open_file_tab(app, sidecar);
		const editor_state = app.diskfiles.get_editor_state(sidecar_file);
		editor_state.current_content = 'v2';
		const release_updates = disk.hold_updates();
		const saving = editor_state.save_changes();
		await flush_reads();
		assert.isTrue(editor_state.saving);

		app.api.diskfile_rename = (input) => {
			calls.push(input);
			return Promise.resolve(
				moved([audio, at('/w/talk.webm')], [sidecar, at('/w/talk.webm.m.transcript.json')])
			);
		};
		const refused = await app.diskfiles.rename(audio, 'talk.webm');
		assert.ok(!refused.ok, 'refused');
		assert.strictEqual(refused.error.code, JSONRPC_ERROR_CODES.conflict);
		assert.deepEqual(calls, [], 'the daemon never asked');
		release_updates();
		assert.isTrue(await saving);
		assert.strictEqual(disk.files.get(sidecar), 'v2');
	});

	test("a sidecar's new name open here refuses the rename", async () => {
		const audio = at('/w/rec.webm');
		await disk.load(audio, null);
		await disk.load(at('/w/rec.webm.m.transcript.json'), '{}');
		const taken = await disk.load(at('/w/talk.webm.m.transcript.json'), '{}');
		app.diskfiles.select(taken.path, true);
		const result = await app.diskfiles.rename(audio, 'talk.webm');
		assert.ok(!result.ok);
		assert.deepEqual(result.error.data, { reason: 'already_exists' });
		assert.deepEqual(calls, []);
	});

	test('a rejected call applies a delete reported meanwhile', async () => {
		app.diskfiles.select(A, true);
		const renaming = app.diskfiles.rename(A, 'b.txt');
		app.diskfiles.remove_by_path(A);
		reply.reject(new Error('socket closed'));
		const result = await renaming;
		assert.isFalse(result.ok);
		assert.isTrue(diskfile.deleted_on_disk);
	});

	test('an uncovered file renamed onto a covered name the filer reported first is covered', async () => {
		app.diskfiles.select(A, true);
		app.diskfiles.set_uncovered(diskfile, true);
		const renaming = app.diskfiles.rename(A, 'b.txt');
		// the filer's add, then a change someone else made — both before the reply
		disk.move(A, B);
		app.diskfiles.upsert(disk.disknode(B));
		// a change reported by another filer, under a nested root
		const nested = parse_or_throw(SerializableDisknode.def.source_dir, '/w/sub/');
		app.diskfiles.upsert({ ...disk.disknode(B), size: 99, mtime: 77, source_dir: nested });
		reply.resolve({ ok: true, value: { renamed: [{ path: A, new_path: B }] } });
		assert.isTrue((await renaming).ok);
		assert.isFalse(diskfile.uncovered);
		assert.strictEqual(app.diskfiles.index.get(B)?.size, 99, 'the newest report kept');
		assert.strictEqual(diskfile.mtime, 77, 'and taken onto the cell');
		assert.strictEqual(diskfile.source_dir, nested, "the report's root taken too");
	});

	test('a file edited at the new name meanwhile is kept, and the old one shows deleted', async () => {
		app.diskfiles.select(A, true);
		const renaming = app.diskfiles.rename(A, 'b.txt');
		app.diskfiles.remove_by_path(A);
		disk.move(A, B);
		const b_file = await disk.load(B, 'text');
		app.diskfiles.select(B, true);
		app.diskfiles.get_editor_state(b_file).current_content = 'edited at b';
		reply.resolve({ ok: true, value: { renamed: [{ path: A, new_path: B }] } });
		assert.isTrue((await renaming).ok);
		assert.strictEqual(app.diskfiles.peek(B), b_file);
		assert.strictEqual(app.diskfiles.find_editor_state(B)?.current_content, 'edited at b');
		assert.strictEqual(app.diskfiles.peek(A), diskfile);
		assert.isTrue(diskfile.deleted_on_disk, 'no ghost: gone from disk, shown so');
	});

	test('refused here, before the daemon', async () => {
		const refused = async (name: string, reason?: string): Promise<void> => {
			const result = await app.diskfiles.rename(A, name);
			assert.isFalse(result.ok, name);
			if (reason !== undefined && !result.ok) {
				assert.deepEqual(result.error.data, { reason }, name);
			}
		};
		for (const name of ['', '.', '..', 'x/y.txt', 'x\\y.txt', 'a.txt']) await refused(name);

		// a new path with a tab here
		await disk.load(B, 'other');
		app.diskfiles.select(B, true);
		await refused('b.txt', 'already_exists');

		// a file being saved
		const editor_state = app.diskfiles.get_editor_state(diskfile);
		editor_state.saving = true;
		await refused('c.txt');
		editor_state.saving = false;

		assert.deepEqual(calls, [], 'the daemon never asked');
	});
});
