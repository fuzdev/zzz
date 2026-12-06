// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, beforeEach, assert } from 'vitest';
import { create_deferred, type Deferred, wait } from '@fuzdev/fuz_util/async.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { EDITOR_TAB_KINDS } from '#lib/editor_tab_kinds.ts';
import { to_file_tab_address } from '#lib/tab_address.ts';

import { content_hash, open_file_tab } from './diskfile_test_helpers.ts';

/**
 * A file tab with no file here: `Diskfiles.check_absent` asks `diskfile_read`
 * why, and the tab reads struck through when the file is gone or out of reach.
 */

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/ws/');
const PATH = parse_or_throw(DiskfilePath, '/ws/gone.txt');

type ReadResult =
	| { ok: true; value: Record<string, unknown> }
	| { ok: false; error: { code: number; message: string; data?: { reason: string } } };

let app: Frontend;
let reads: Array<{ path: DiskfilePath; deferred: Deferred<ReadResult> }>;

beforeEach(() => {
	app = new Frontend();
	reads = [];
	(app as unknown as { api: unknown }).api = {
		diskfile_read: ({ path }: { path: DiskfilePath }) => {
			const deferred = create_deferred<ReadResult>();
			reads.push({ path, deferred });
			return deferred.promise;
		}
	};
});

const read_ok = (contents: string): ReadResult => ({
	ok: true,
	value: {
		contents,
		unloaded_reason: null,
		hash: content_hash(contents),
		size: contents.length,
		ctime: 1,
		mtime: 1
	}
});

const refused = (reason: string | null, message = 'refused'): ReadResult => ({
	ok: false,
	error: { code: -32602, message, ...(reason === null ? {} : { data: { reason } }) }
});

/** Asks why `PATH` has no file, answering its read with `result`. */
const check = async (result: ReadResult): Promise<void> => {
	const checking = app.diskfiles.check_absent(PATH);
	assert.strictEqual(reads.length, 1, 'one read');
	reads.shift()!.deferred.resolve(result);
	await checking;
};

const present = () => EDITOR_TAB_KINDS.file.present(app, { kind: 'file', path: PATH });

test('a tab with no file reads as its path until asked', () => {
	open_file_tab(app, PATH);
	assert.isUndefined(app.diskfiles.peek(PATH));
	const presentation = present();
	assert.strictEqual(presentation.label, PATH);
	assert.isFalse(presentation.struck);
});

test('missing, outside every root, and protected strike the tab; why is kept', async () => {
	for (const [reason, status] of [
		['path_not_found', 'not found'],
		['path_not_allowed', 'outside the open projects'],
		['protected_dir_not_allowed', 'in a protected directory']
	] as const) {
		app.diskfiles.absent.clear();
		open_file_tab(app, PATH);
		await check(refused(reason));
		assert.deepEqual(app.diskfiles.absent.get(PATH), {
			kind: 'refused',
			reason,
			message: 'refused'
		});
		const presentation = present();
		assert.isTrue(presentation.struck, reason);
		assert.strictEqual(presentation.status, status);
		assert.strictEqual(presentation.title, `${PATH} — ${status}`);
	}
});

test('another refusal says it, unstruck', async () => {
	open_file_tab(app, PATH);
	await check(refused('symlink_not_allowed', 'a symlink'));
	assert.isFalse(present().struck);
	assert.strictEqual(present().status, 'unreadable');
});

test('a file read but not in the index is unindexed, unstruck, and gets no cell', async () => {
	open_file_tab(app, PATH);
	await check(read_ok('hi'));
	assert.deepEqual(app.diskfiles.absent.get(PATH), { kind: 'unindexed' });
	assert.isFalse(present().struck);
	assert.isUndefined(app.diskfiles.peek(PATH));
});

test('asks once while a read is out, and not at all for a path with a cell', async () => {
	open_file_tab(app, PATH);
	const first = app.diskfiles.check_absent(PATH);
	void app.diskfiles.check_absent(PATH);
	assert.strictEqual(reads.length, 1);
	reads.shift()!.deferred.resolve(refused('path_not_found'));
	await first;
	void app.diskfiles.check_absent(PATH);
	assert.strictEqual(reads.length, 0, 'known already');

	const indexed = parse_or_throw(DiskfilePath, '/ws/here.txt');
	app.diskfiles.add_initial([{ id: indexed, source_dir: SOURCE_DIR, size: 1, ctime: 1, mtime: 1 }]);
	open_file_tab(app, indexed);
	assert.ok(app.diskfiles.peek(indexed));
	const before = reads.length;
	void app.diskfiles.check_absent(indexed);
	assert.strictEqual(reads.length, before, 'no read of its own');
});

test('the file arriving in the index forgets why it was absent', async () => {
	open_file_tab(app, PATH);
	await check(refused('path_not_found'));
	app.diskfiles.upsert({ id: PATH, source_dir: SOURCE_DIR, size: 1, ctime: 1, mtime: 1 });
	assert.isFalse(app.diskfiles.absent.has(PATH));
	assert.ok(app.diskfiles.peek(PATH), 'the tab holds its cell now');
	assert.isFalse(present().struck);
});

test('closing the tab forgets it; a tab closed while asking records nothing', async () => {
	const tab = open_file_tab(app, PATH);
	await check(refused('path_not_found'));
	app.editor.close_tab(tab);
	await wait();
	assert.isFalse(app.diskfiles.absent.has(PATH));

	const again = open_file_tab(app, PATH);
	const checking = app.diskfiles.check_absent(PATH);
	app.editor.close_tab(again);
	await wait();
	reads.shift()!.deferred.resolve(refused('path_not_found'));
	await checking;
	assert.isFalse(app.diskfiles.absent.has(PATH));
	assert.isUndefined(app.editor.active_group.get(to_file_tab_address(PATH)));
});

test('a read landing after the file got a cell records nothing', async () => {
	open_file_tab(app, PATH);
	const checking = app.diskfiles.check_absent(PATH);
	app.diskfiles.upsert({ id: PATH, source_dir: SOURCE_DIR, size: 1, ctime: 1, mtime: 1 });
	// the check's read went first; the cell's own content read follows it
	reads[0]!.deferred.resolve(refused('path_not_found'));
	await checking;
	assert.isFalse(app.diskfiles.absent.has(PATH));
});

test('a snapshot or a project closed asks again, keeping the answer until the new one lands', async () => {
	for (const snapshot of [
		() => app.diskfiles.reconcile([], [SOURCE_DIR]),
		() => app.diskfiles.add_initial([]),
		// a project closed
		() => app.diskfiles.release_uncovered([SOURCE_DIR])
	]) {
		app.diskfiles.absent.clear();
		open_file_tab(app, PATH);
		await check(refused(null, 'the socket closed'));
		snapshot();
		assert.strictEqual(reads.length, 1, 'asked again');
		assert.strictEqual(app.diskfiles.absent.get(PATH)?.kind, 'refused', 'kept meanwhile');
		reads.shift()!.deferred.resolve(refused('path_not_found'));
		await wait();
		assert.deepEqual(app.diskfiles.absent.get(PATH), {
			kind: 'refused',
			reason: 'path_not_found',
			message: 'refused'
		});
	}
});

test('a read out across a snapshot asks again, keeping the later answer', async () => {
	open_file_tab(app, PATH);
	const checking = app.diskfiles.check_absent(PATH);
	app.diskfiles.reconcile([], [SOURCE_DIR]);
	reads.shift()!.deferred.resolve(refused('path_not_allowed'));
	await wait();
	assert.strictEqual(reads.length, 1, 'asked again');
	reads.shift()!.deferred.resolve(refused('path_not_found'));
	await checking;
	assert.strictEqual(app.diskfiles.absent.get(PATH)?.kind, 'refused');
	assert.strictEqual(
		(app.diskfiles.absent.get(PATH) as { reason: string | null }).reason,
		'path_not_found'
	);
});
