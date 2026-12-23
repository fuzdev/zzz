import { Cell, type CellOptions } from './cell.svelte.ts';
import {
	DiskfileDirectoryPath,
	DiskfileJson,
	type DiskfileContentStatus,
	type DiskfilePath,
	type DiskfileUnloadedReason,
	type DiskfileUnloadedStatus
} from './diskfile_types.ts';
import { to_preview } from './helpers.ts';
import type { PartUnion } from './part.svelte.ts';

// TODO support directories/folders

export interface DiskfileOptions extends CellOptions<typeof DiskfileJson> {}

export class Diskfile extends Cell<typeof DiskfileJson> {
	path: DiskfilePath = $state.raw()!;
	source_dir: DiskfileDirectoryPath = $state.raw()!;

	/** The file's text, `null` until it's loaded — see `content_status`. */
	content: string | null = $state.raw()!;

	/**
	 * The BLAKE3 of `content`'s bytes as the read that brought it found them
	 * (`diskfile_read`'s `hash`), which a save sends as its base
	 * (`DiskfileEditorState.last_seen_disk_hash`). Set with `content` by
	 * `Diskfiles` alone, `null` with it, and `null` for content that didn't
	 * come from a read (seeded from JSON). Transient client state, not serialized.
	 */
	content_hash: string | null = $state.raw(null);

	/**
	 * Where the content stands while `content` is `null` — `content_status`
	 * then. Transient client state, not serialized; written by `Diskfiles`,
	 * which loads contents on demand (`Diskfiles.ensure_content`).
	 */
	unloaded_status: DiskfileUnloadedStatus = $state.raw('unrequested');

	/**
	 * Why a read found no text to load (over 4 MiB, not UTF-8). `null`
	 * otherwise, including for a read that failed (`content_error`).
	 */
	unloaded_reason: DiskfileUnloadedReason | null = $state.raw(null);

	/**
	 * The error of a failed read, kept until a read succeeds or the content
	 * drops to `unrequested`. `null` otherwise. A failed first read makes the file `unloadable`; a
	 * failed re-read keeps the content it had.
	 */
	content_error: string | null = $state.raw(null);

	/**
	 * The `data.reason` the backend gave the failed read in `content_error`
	 * (`path_not_found` — `ERROR_PATH_NOT_FOUND` — for a file gone from disk),
	 * `null` when it gave none, or when no read failed. Set and cleared with
	 * `content_error`.
	 */
	content_error_reason: string | null = $state.raw(null);

	/**
	 * Where the content stands: `loaded` whenever `content` holds it, else
	 * `unloaded_status` — not asked for yet, on its way, or not loadable. A
	 * loaded file stays `loaded` while it's read again, keeping its content until
	 * the new one lands. A change on disk can instead drop it to `unrequested`,
	 * when nothing holds it and it has no editing state (`Diskfiles.upsert`).
	 */
	readonly content_status: DiskfileContentStatus = $derived(
		this.content !== null ? 'loaded' : this.unloaded_status
	);

	size: number | null = $state.raw()!;

	mtime: number | null = $state.raw()!;

	/**
	 * The file is gone from disk, but this diskfile is kept, as for a draft or
	 * a tab (`Diskfiles.remove_by_path`). Saving recreates it exclusively
	 * (`Diskfiles.create_exclusive`), so a file that's there after all is never
	 * written over. Transient client state, not serialized — cleared when the
	 * path reappears on disk. Set it through `Diskfiles.set_deleted_on_disk`,
	 * which keeps the index in step.
	 */
	deleted_on_disk: boolean = $state.raw(false);

	/**
	 * The file isn't in the index, though it may be on disk, and this diskfile
	 * is kept, as for a draft or a tab — its project closed, say
	 * (`Diskfiles.release_uncovered`). No change on disk is reported for it,
	 * and a save checks the version it was based on. Never set with
	 * `deleted_on_disk`. Transient client state, not serialized — cleared when
	 * the index reports the path again. Set it through
	 * `Diskfiles.set_uncovered`, which keeps the index in step.
	 */
	uncovered: boolean = $state.raw(false);

	readonly part: PartUnion | undefined = $derived(
		this.app.parts.find_part_by_diskfile_path(this.path)
	);

	/**
	 * e.g. `bar/foo.json` inside the zzz dir, or an absolute path outside it —
	 * what a prompt's XML `path` attribute names; the UI prints `path_label`.
	 * Without a zzz dir it is `Frontend.zzz_dir`'s own `undefined` or `null`.
	 */
	readonly path_relative: string | null | undefined = $derived(
		this.app.diskfiles.to_relative_path(this.path)
	);

	/** The path as the UI prints it — see `Diskfiles.to_path_label`. */
	readonly path_label: string = $derived(this.app.diskfiles.to_path_label(this.path));

	/**
	 * Whether the file's content is loaded (`content_status`). While it isn't
	 * — not yet, or not loadable — `content` says nothing about what's on
	 * disk: the file can't be edited or saved over (see
	 * `to_diskfile_unloaded_message`).
	 */
	readonly content_loaded: boolean = $derived(this.content !== null);

	readonly content_preview: string = $derived(to_preview(this.content));

	constructor(options: DiskfileOptions) {
		super(DiskfileJson, options);
		this.init();
	}
}
