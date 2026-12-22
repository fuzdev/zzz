import { flushSync, untrack } from 'svelte';
import { assert } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_deferred } from '@fuzdev/fuz_util/async.ts';
import { hash_blake3 } from '@fuzdev/fuz_util/hash_blake3.ts';
import type { JsonrpcErrorObject } from '@fuzdev/fuz_app/http/jsonrpc.ts';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';

import {
	DiskfilePath,
	SerializableDisknode,
	SnapshotFiles,
	type DiskfileDirectoryPath,
	type SnapshotFile
} from '#lib/diskfile_types.ts';
import { decode_snapshot_files, disknode_to_diskfile_json } from '#lib/diskfile_helpers.ts';
import type { Diskfile } from '#lib/diskfile.svelte.ts';
import type { Frontend } from '#lib/frontend.svelte.ts';
import type { EditorTab } from '#lib/editor_tab.svelte.ts';
import { to_file_tab_address } from '#lib/tab_address.ts';

import { stub_app_api, result_error, type ApiResult } from './api_test_helpers.ts';

/**
 * A file's content hash as the backend computes it (`diskfile_read`'s
 * `hash`, `diskfile_update`'s): BLAKE3 of its UTF-8 bytes, bare lowercase hex.
 */
export const content_hash = (content: string): string => hash_blake3(content);

/** A `diskfile_update` success as the backend answers it: the written bytes' hash. */
export const update_ok = (content: string): { ok: true; value: { hash: string } } => ({
	ok: true,
	value: { hash: content_hash(content) }
});

/** A `diskfile_read` success for a loaded text file. */
export const read_ok = (contents: string): ApiResult<'diskfile_read'> => ({
	ok: true,
	value: {
		contents,
		unloaded_reason: null,
		hash: content_hash(contents),
		size: new TextEncoder().encode(contents).length,
		ctime: 1,
		mtime: 1
	}
});

/**
 * Replaces `app.diskfiles.update` with one that applies every save to the cell
 * at its path and succeeds, whatever the cell's state or the `expected_hash`.
 * `install_fake_disk` alone refuses a save as the backend does.
 */
export const stub_diskfile_saves = (app: Frontend): Frontend => {
	app.diskfiles.update = (path, content) => {
		const diskfile = app.diskfiles.peek(path);
		if (diskfile) {
			diskfile.content = content;
			diskfile.content_hash = content_hash(content);
		}
		return Promise.resolve(update_ok(content));
	};
	return app;
};

/**
 * What a test answers a held `diskfile_update` with — success, whose hash
 * `answer_update` fills in from the content written, or the error.
 */
export type HeldUpdateResult =
	{ ok: true; value?: unknown } | { ok: false; error: JsonrpcErrorObject };

/** The `diskfile_update` result a held write of `content` answers with `result`. */
export const answer_update = (
	content: string,
	result: HeldUpdateResult
): { ok: true; value: { hash: string } } | { ok: false; error: JsonrpcErrorObject } =>
	result.ok ? update_ok(content) : result;

/**
 * Encodes `disknodes` as a snapshot reply carries them (`SnapshotFiles`), as
 * the backend does: grouped by `source_dir` in sorted order, each path
 * relative to it, `ctime` left off when it equals `mtime`.
 */
export const encode_snapshot_files = (disknodes: Array<SerializableDisknode>): SnapshotFiles => {
	const groups: Map<DiskfileDirectoryPath, Array<SnapshotFile>> = new Map();
	for (const { id, source_dir, size, ctime, mtime } of disknodes) {
		if (!id.startsWith(source_dir)) throw Error(`${id} is outside ${source_dir}`);
		let files = groups.get(source_dir);
		if (!files) groups.set(source_dir, (files = []));
		const rel = id.slice(source_dir.length);
		files.push(ctime === mtime ? [rel, size, mtime] : [rel, size, mtime, ctime]);
	}
	return Array.from(groups, ([dir, files]) => ({ dir, files })).sort((a, b) =>
		a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0
	);
};

/**
 * A snapshot reply's `files` as the app reads them: parsed by the strict
 * `SnapshotFiles` schema, then decoded (`decode_snapshot_files`).
 */
export const parse_snapshot_files = (files: unknown): Array<SerializableDisknode> =>
	decode_snapshot_files(parse_or_throw(SnapshotFiles, files));

/** Lets queued content reads start and landed ones apply. */
export const flush_reads = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The files behind a test app's `diskfile_read`. The backend's disknodes
 * carry metadata only, so a test that wants a file's content in the app
 * writes it here, and the app reads it back as it would from the backend.
 */
export interface FakeDisk {
	/**
	 * What each path reads as: its text, or `null` for a file that can't load
	 * as text (read as not UTF-8). A read of a path missing here fails as the
	 * backend's does (`not_found`, `path_not_found`).
	 */
	readonly files: Map<string, string | null>;
	/** Every path read, in order. */
	readonly reads: Array<string>;
	/** The disknode the filer reports for `path` now — metadata only. */
	disknode: (path: string) => SerializableDisknode;
	/**
	 * Writes `path` here and reports it as the filer does (`filer_change`,
	 * metadata only) — what the app then does is its own: a file held eagerly
	 * (an editing state, or a part's) reads it back once `flush_reads` lets
	 * the read land, and any other is left `unrequested`. `type` is the change
	 * reported, by default `add` for a path the app doesn't hold and `change`
	 * for one it does.
	 */
	write: (path: string, contents: string | null, type?: 'add' | 'change') => Diskfile;
	/**
	 * Writes `path` as `write` does, then loads it in the app through its own
	 * read (`Diskfiles.ensure_content`) — a file as a view would find it.
	 */
	load: (path: string, contents: string | null, type?: 'add' | 'change') => Promise<Diskfile>;
	/**
	 * Holds every read until the returned release is called — a read in
	 * flight, for a test to act while the app waits on it. Reads answer with
	 * what the disk holds at release.
	 */
	hold_reads: () => () => void;
	/**
	 * Fails the next `count` reads with `message`, as a dropped socket or a
	 * read error would — each failure decided when the read answers.
	 */
	fail_reads: (count: number, message?: string) => void;
	/**
	 * Moves `from`'s bytes to `to` here, as a rename on disk does — reporting
	 * nothing, so a test sends the filer's delete and add when it chooses.
	 */
	move: (from: string, to: string) => void;
	/**
	 * Every `diskfile_update` the app sent, in order. The fake answers it as
	 * the backend does — with `expected_hash`, only if the file still holds
	 * those bytes (else `conflict` / `disk_changed`) — and writes `files`
	 * without reporting the change: a test reports it (`write`) when the
	 * filer would have.
	 */
	readonly updates: Array<{ path: string; content: string; expected_hash?: string }>;
	/**
	 * Every `diskfile_create` the app sent, in order. The fake answers it as
	 * the backend does — refused with `conflict` / `already_exists` when the
	 * path holds a file, writing nothing — and, like `updates`, reports
	 * nothing.
	 */
	readonly creates: Array<{ path: string; content: string }>;
	/**
	 * Holds every `diskfile_update` until the returned release is called — a
	 * save in flight, for a test to change the disk before the backend's
	 * compare. Each answers by what the disk holds at release.
	 */
	hold_updates: () => () => void;
}

/**
 * Puts a `FakeDisk` behind `app`: replaces `app.api` with one answering
 * `diskfile_read`, `diskfile_update`, and `diskfile_create` from it — a test needing other
 * methods adds them. Saves go through it unless `stub_diskfile_saves`
 * replaced `Diskfiles.update`.
 */
export const install_fake_disk = (
	app: Frontend,
	source_dir: DiskfileDirectoryPath | string
): FakeDisk => {
	const dir = parse_or_throw(SerializableDisknode.def.source_dir, source_dir);
	const files: Map<string, string | null> = new Map();
	const reads: Array<string> = [];
	// each write moves its file's mtime, as a write on disk does
	const mtimes: Map<string, number> = new Map();
	const sizes: Map<string, number> = new Map();
	let held: Promise<void> | null = null;
	const failures: Array<string> = [];
	const updates: FakeDisk['updates'] = [];
	const creates: FakeDisk['creates'] = [];
	let held_updates: Promise<void> | null = null;

	const disknode = (path: string): SerializableDisknode => ({
		id: parse_or_throw(DiskfilePath, path),
		source_dir: dir,
		size: sizes.get(path) ?? null,
		ctime: 1,
		mtime: mtimes.get(path) ?? 1
	});

	stub_app_api(app, {
		diskfile_read: async ({ path }) => {
			reads.push(path);
			if (held) await held;
			const failure = failures.shift();
			if (failure !== undefined) {
				return result_error(JSONRPC_ERROR_CODES.internal_error, failure);
			}
			if (!files.has(path)) {
				// as the backend answers a missing file
				return result_error(
					JSONRPC_ERROR_CODES.not_found,
					`failed to read file: No such file or directory: ${path}`,
					{ reason: 'path_not_found' }
				);
			}
			const contents = files.get(path)!;
			return {
				ok: true,
				value: {
					contents,
					unloaded_reason: contents === null ? 'not_utf8' : null,
					hash: contents === null ? null : content_hash(contents),
					size: sizes.get(path) ?? 0,
					ctime: 1,
					mtime: mtimes.get(path) ?? 1
				}
			};
		},
		diskfile_update: async (input) => {
			updates.push(input);
			if (held_updates) await held_updates;
			const { path, content, expected_hash } = input;
			if (expected_hash !== undefined) {
				const current = files.get(path);
				if (current == null || content_hash(current) !== expected_hash) {
					return result_error(
						JSONRPC_ERROR_CODES.conflict,
						`failed to write file: File changed on disk since it was read: ${path}`,
						{ reason: 'disk_changed' }
					);
				}
			}
			files.set(path, content);
			sizes.set(path, new TextEncoder().encode(content).length);
			mtimes.set(path, (mtimes.get(path) ?? 1) + 1);
			return update_ok(content);
		},
		diskfile_create: (input) => {
			creates.push(input);
			const { path, content } = input;
			if (files.has(path)) {
				return Promise.resolve(
					result_error(
						JSONRPC_ERROR_CODES.conflict,
						`failed to create file: File already exists: ${path}`,
						{ reason: 'already_exists' }
					)
				);
			}
			files.set(path, content);
			sizes.set(path, new TextEncoder().encode(content).length);
			mtimes.set(path, (mtimes.get(path) ?? 1) + 1);
			return Promise.resolve({ ok: true, value: null });
		}
	});

	const write: FakeDisk['write'] = (path, contents, type) => {
		files.set(path, contents);
		sizes.set(path, contents === null ? 1 : new TextEncoder().encode(contents).length);
		mtimes.set(path, (mtimes.get(path) ?? 1) + 1);
		const node = disknode(path);
		const known = app.diskfiles.has_path(node.id);
		// a cell for the test to hold on to, as the app makes for a file something holds
		if (!app.diskfiles.peek(node.id)) app.diskfiles.add(disknode_to_diskfile_json(node));
		app.diskfiles.handle_change({
			change: { type: type ?? (known ? 'change' : 'add'), path: node.id },
			disknode: node
		});
		return app.diskfiles.peek(node.id)!;
	};

	return {
		files,
		reads,
		disknode,
		write,
		load: async (path, contents, type) => {
			const diskfile = write(path, contents, type);
			await app.diskfiles.ensure_content(diskfile);
			return diskfile;
		},
		updates,
		creates,
		hold_updates: () => {
			const deferred = create_deferred<void>();
			held_updates = deferred.promise;
			return () => {
				held_updates = null;
				deferred.resolve();
			};
		},
		move: (from, to) => {
			if (!files.has(from)) return;
			files.set(to, files.get(from)!);
			files.delete(from);
			for (const meta of [mtimes, sizes]) {
				if (meta.has(from)) meta.set(to, meta.get(from)!);
				meta.delete(from);
			}
		},
		fail_reads: (count, message = 'read failed') => {
			for (let i = 0; i < count; i++) failures.push(message);
		},
		hold_reads: () => {
			const deferred = create_deferred<void>();
			held = deferred.promise;
			return () => {
				held = null;
				deferred.resolve();
			};
		}
	};
};

/**
 * An external write, as the filer broadcasts it (metadata only), with the
 * read of the new content it sets off for a file held eagerly landed.
 */
export const write_externally = async (
	disk: FakeDisk,
	path: DiskfilePath,
	contents: string | null
): Promise<Diskfile> => {
	const diskfile = await disk.load(path, contents);
	await flush_reads();
	flushSync();
	return diskfile;
};

/**
 * The cell at `path` as a test reaches for it — the one there, else one
 * made from the index's record and kept until the path is released (see
 * `Diskfiles.add`), as every file had one before cells were made on
 * demand; `undefined` when no file is known there. Unlike `acquire` it
 * doesn't hold the path, so the file isn't held eagerly. Untracked, so a
 * test can call it in an effect.
 */
export const seed_diskfile = (app: Frontend, path: string): Diskfile | undefined =>
	untrack(() => {
		const { diskfiles } = app;
		const diskfile_path = path as DiskfilePath;
		const existing = diskfiles.peek(diskfile_path);
		if (existing) return existing;
		const record = diskfiles.get_by_path(diskfile_path);
		if (!record) return undefined;
		const diskfile = diskfiles.add(disknode_to_diskfile_json(record));
		// `add` makes the record from the cell, which keeps no `ctime`
		diskfiles.upsert(record);
		return diskfile;
	});

/**
 * The tab of the file at `path` in the active group, opened (permanent) if
 * it has none — what a file view is given (`DiskfileViewerProps.tab`).
 * Untracked, so a test can call it in an effect.
 */
export const open_file_tab = (app: Frontend, path: string): EditorTab =>
	untrack(() => {
		const address = to_file_tab_address(path as DiskfilePath);
		const group = app.editor.active_group;
		return group.get(address) ?? group.open(address);
	});

/**
 * `props` for a file view, given the tab of `props.diskfile` (`open_file_tab`,
 * opened now) unless they name one. Read through getters, so a test that
 * swaps `props.diskfile` on a `$state` object swaps the tab too — to the
 * new file's tab in the active group, which the test opens first.
 */
export const with_file_tab = (
	app: Frontend,
	props: Record<string, unknown>
): Record<string, unknown> => {
	const diskfile = props.diskfile as Diskfile | undefined;
	if (props.tab !== undefined || !diskfile) return props;
	open_file_tab(app, diskfile.path);
	const result: Record<string, unknown> = {};
	for (const key of Object.keys(props)) {
		Object.defineProperty(result, key, { get: () => props[key], enumerable: true });
	}
	Object.defineProperty(result, 'tab', {
		get: () => {
			const { path } = props.diskfile as Diskfile;
			const tab = app.editor.active_group.get(to_file_tab_address(path));
			if (!tab) throw Error(`no tab of ${path} in the active group — open one first`);
			return tab;
		},
		enumerable: true
	});
	return result;
};

/**
 * The `ellipsis` element truncates a long path, so the unsaved and deleted
 * markers sit after it, outside it, where truncation can't clip them.
 */
export const assert_markers_outside_truncation = (target: HTMLElement, path: string): void => {
	const truncating = Array.from(target.querySelectorAll('.ellipsis'));
	assert.strictEqual(truncating.length, 1, 'one truncating element');
	assert.strictEqual(truncating[0]!.textContent.trim(), path, 'holding the path alone');
	for (const marker of ['●', '(deleted)']) {
		const el = Array.from(target.querySelectorAll('[aria-hidden="true"]')).find(
			(e) => e.textContent.trim() === marker
		);
		assert.ok(el, `shows ${marker}`);
		assert.isNull(el.closest('.ellipsis'), `${marker} is outside the truncation`);
	}
};
