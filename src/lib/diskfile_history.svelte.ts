// @slop Claude Sonnet 3.7

import {
	array,
	boolean,
	number,
	object,
	string,
	with_default,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import { EMPTY_OBJECT } from '@fuzdev/fuz_util/object.ts';
import { create_uuid, type Uuid, UuidWithDefault } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { DiskfilePath } from './diskfile_types.ts';
import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';

export const HistoryEntry = object({
	id: UuidWithDefault,
	/** Milliseconds since the epoch. */
	created: number,
	content: string,
	label: string,
	is_disk_change: with_default(boolean, false),
	/** The disk state the history starts from: the first content loaded, or the one a clear kept. */
	is_original_state: with_default(boolean, false),
	/** An edit that was set aside unsaved — kept so its text can still be restored. */
	is_discarded_edit: with_default(boolean, false)
});
export type HistoryEntry = Infer<typeof HistoryEntry>;

/** Default cap on the number of entries a `DiskfileHistory` keeps. */
export const DISKFILE_HISTORY_MAX_ENTRIES = 100;

/**
 * Default cap on the total content length (UTF-16 code units) a
 * `DiskfileHistory` keeps — about four versions of a file at the 4 MiB read limit.
 */
export const DISKFILE_HISTORY_MAX_CONTENT_LENGTH = 16 * 1024 * 1024;

export const DiskfileHistoryJson = cell_json_schema(
	{
		path: DiskfilePath,
		entries: with_default_fn(array(HistoryEntry), () => []),
		max_entries: with_default(number, DISKFILE_HISTORY_MAX_ENTRIES), // TODO rename? `history_size`? `max_size`? `capacity`?
		max_content_length: with_default(number, DISKFILE_HISTORY_MAX_CONTENT_LENGTH)
	},
	'DiskfileHistory'
);
export type DiskfileHistoryJson = Infer<typeof DiskfileHistoryJson>;
export type DiskfileHistoryJsonInput = InferInput<typeof DiskfileHistoryJson>;

export type DiskfileHistoryOptions = CellOptions<typeof DiskfileHistoryJson>;

export interface DiskfileHistoryAddEntryOptions {
	is_disk_change?: boolean;
	is_original_state?: boolean;
	is_discarded_edit?: boolean;
	label?: string;
	/**
	 * Milliseconds since the epoch, which places the entry in the history.
	 *
	 * @default Date.now()
	 */
	created?: number;
	/** The new entry's id — say a draft's, becoming an entry, so a view keeps its row. */
	id?: Uuid;
	/** An entry trimming must keep, e.g. the one an editor shows. */
	keep_id?: Uuid | null;
}

/**
 * Stores the disk, saved, and discarded states of a single diskfile, newest
 * first. Owned by the file's app-level `DiskfileEditorState`. The file's
 * draft isn't here — it's in `Diskfiles.drafts`.
 *
 * Capped by `max_entries` and `max_content_length`: `add_entry` drops the
 * oldest entries past either cap (discarded edits included), but never the
 * newest saved state or the caller's `keep_id`, which can exceed the caps.
 */
export class DiskfileHistory extends Cell<typeof DiskfileHistoryJson> {
	path: DiskfilePath = $state.raw()!;
	/**
	 * Newest first by `created`. Decoded entries are taken as given: never
	 * sorted, and not trimmed until the next `add_entry`.
	 */
	entries: Array<HistoryEntry> = $state()!;
	max_entries: number = $state.raw()!;
	max_content_length: number = $state.raw()!;

	/** The newest entry, the first of `entries`. */
	readonly current_entry: HistoryEntry | null = $derived(this.entries[0] ?? null);

	constructor(options: DiskfileHistoryOptions) {
		super(DiskfileHistoryJson, options);
		this.init();
	}

	/**
	 * Adds a history entry, placed by its `created` — or returns the current
	 * one, ignoring `id` and `created`, when it's a duplicate: the same
	 * content, the same kind (a discarded edit, or a saved state when not
	 * given), and the same `is_disk_change` / `is_original_state` / `label`
	 * wherever `options` sets them. So adding a saved state never returns a
	 * discarded edit that happens to hold its content.
	 *
	 * An entry that isn't the newest saved state can be trimmed as it's added,
	 * and is then returned though it isn't in `entries`. Pass its id as both
	 * `id` and `keep_id` to keep it.
	 */
	add_entry(content: string, options: DiskfileHistoryAddEntryOptions = EMPTY_OBJECT): HistoryEntry {
		// Don't add duplicate entries with the same content and metadata back-to-back
		if (
			this.current_entry?.content === content &&
			this.#has_same_metadata(this.current_entry, options)
		) {
			return this.current_entry;
		}

		const entry: HistoryEntry = {
			id: options.id ?? create_uuid(),
			created: options.created ?? Date.now(),
			content,
			label: options.label ?? '',
			is_disk_change: options.is_disk_change ?? false,
			is_original_state: options.is_original_state ?? false,
			is_discarded_edit: options.is_discarded_edit ?? false
		};

		const new_entries = [...this.entries];
		insert_sorted(new_entries, entry);
		this.entries = this.#trim(new_entries, options.keep_id ?? null);

		// the stored proxy, so callers' mutations are reactive
		return this.find_entry_by_id(entry.id) ?? entry;
	}

	/**
	 * Drops the oldest entries until `entries` fits `max_entries` and
	 * `max_content_length`, sparing the newest saved state and `keep_id`.
	 */
	#trim(entries: Array<HistoryEntry>, keep_id: Uuid | null): Array<HistoryEntry> {
		let count = entries.length;
		let length = 0;
		for (const entry of entries) length += entry.content.length;
		if (count <= this.max_entries && length <= this.max_content_length) return entries;

		const newest_saved = entries.find((entry) => !entry.is_discarded_edit);
		const removed: Set<HistoryEntry> = new Set();
		for (let i = entries.length - 1; i >= 0; i--) {
			if (count <= this.max_entries && length <= this.max_content_length) break;
			const entry = entries[i]!; // loop bounds guarantee
			if (entry === newest_saved || entry.id === keep_id) continue;
			removed.add(entry);
			count--;
			length -= entry.content.length;
		}
		return removed.size ? entries.filter((entry) => !removed.has(entry)) : entries;
	}

	/**
	 * Whether `entry` matches `options`: `is_discarded_edit` always (`false` by
	 * default), the other flags and the label only where given.
	 */
	#has_same_metadata(entry: HistoryEntry, options: DiskfileHistoryAddEntryOptions): boolean {
		return (
			entry.is_discarded_edit === (options.is_discarded_edit ?? false) &&
			entry.is_disk_change === (options.is_disk_change ?? entry.is_disk_change) &&
			entry.is_original_state === (options.is_original_state ?? entry.is_original_state) &&
			entry.label === (options.label ?? entry.label)
		);
	}

	// TODO maybe make a map for faster lookup?
	find_entry_by_id(id: Uuid): HistoryEntry | undefined {
		return this.entries.find((entry) => entry.id === id);
	}

	get_content(id: Uuid): string | null {
		const entry = this.find_entry_by_id(id);
		return entry ? entry.content : null;
	}
}

/**
 * Inserts `entry` into `entries` (newest first), before any with the same
 * `created`, so the later add comes first.
 *
 * @mutates entries - splices `entry` in
 */
const insert_sorted = (entries: Array<HistoryEntry>, entry: HistoryEntry): void => {
	let index = 0;
	while (index < entries.length && entries[index]!.created > entry.created) index++;
	entries.splice(index, 0, entry);
};
