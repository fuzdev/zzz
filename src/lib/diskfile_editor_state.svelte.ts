// @slop Claude Sonnet 3.7

import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { to_error_message } from '@fuzdev/fuz_util/error.ts';
import { untrack } from 'svelte';

import { estimate_token_count } from './helpers.ts';
import type { Diskfile } from './diskfile.svelte.ts';
import type { DiskfileContentStatus, DiskfilePath } from './diskfile_types.ts';
import {
	ERROR_ALREADY_EXISTS,
	ERROR_DISK_CHANGED,
	ERROR_PATH_NOT_FOUND,
	to_diskfile_unloaded_message
} from './diskfile_helpers.ts';
import type { Frontend } from './frontend.svelte.ts';
import { DiskfileHistory, type HistoryEntry } from './diskfile_history.svelte.ts';
import type { Draft } from './drafts.svelte.ts';

/** `save_error` for a save of a file in no open project (`DiskfileEditorState.dormant`). */
export const SAVE_ERROR_DORMANT = "not saved — its project isn't open; reopen it to save";

/** `save_error` for a save that found the file gone — its delete not reported yet. */
export const SAVE_ERROR_DELETED_ON_DISK = 'not saved — the file was deleted on disk';

/**
 * `save_error` for a save that found the file gone, now flagged
 * `deleted_on_disk` — so the next save recreates it.
 */
export const SAVE_ERROR_RECREATES =
	'not saved — the file was deleted on disk; saving again recreates it';

/**
 * `save_error` for an overwrite refused because a newer version than the one
 * shown is on disk.
 */
export const SAVE_ERROR_CHANGED_AGAIN = 'not saved — the file changed on disk again';

/** Label of a file's draft as the views list it with the history (`DiskfileEditorState.draft_entry`). */
export const HISTORY_LABEL_UNSAVED_EDIT = 'Unsaved edit';
/** Label of a history entry recording a disk state. */
export const HISTORY_LABEL_DISK_CHANGE = 'Disk change';
/** Label of a draft set aside unsaved (see `DiskfileEditorState`). */
export const HISTORY_LABEL_DISCARDED_EDIT = 'Discarded edit';

/**
 * Rounded percent change `diff` makes to `original`. An empty original has no
 * meaningful ratio, so any growth from it reads as 100% and no change as 0%.
 */
const to_diff_percent = (diff: number, original: number): number => {
	if (diff === 0) return 0;
	if (original <= 0) return 100;
	return Math.round((diff / original) * 100);
};

/** Whether `entry` records a saved or disk state — not a discarded edit. */
const is_saved_state = (entry: HistoryEntry): boolean => !entry.is_discarded_edit;

/** What an overwrite is checked against, taken when the user asks for it — see `save_changes`. */
interface OverwriteBase {
	/** The hash of the disk version shown, `null` when it's `forced` or not known yet. */
	readonly hash: string | null;
	/** The text of the disk version shown, compared when it runs if `hash` wasn't known. */
	readonly content: string | null;
	/**
	 * Asked for after a failed read of a file still on disk, when no version can be
	 * trusted as shown, so it writes over whatever is there.
	 */
	readonly forced: boolean;
}

/** A `save_changes` write in flight: the content it writes, and its result. */
interface InFlightSave {
	readonly content: string;
	/** Whether the user asked to overwrite a change on disk (`DiskfileSaveOptions.overwrite`). */
	readonly overwrite: boolean;
	/**
	 * Whether the write recreates a file deleted on disk (`Diskfile.deleted_on_disk`)
	 * — exclusively (`Diskfiles.create_exclusive`), so it never replaces a
	 * file that's there after all, or is there again.
	 */
	readonly create: boolean;
	/**
	 * The hash of the disk content the write is based on, which the backend
	 * compares before writing (`diskfile_update`'s `expected_hash`) — `null`
	 * to write over whatever is there. Unused by a `create`.
	 */
	readonly expected_hash: string | null;
	saving: Promise<boolean>;
}

/** Options for `DiskfileEditorState.save_changes`. */
export interface DiskfileSaveOptions {
	/**
	 * Save even though the file changed on disk under the edit
	 * (`has_conflict`) — the user chose to overwrite the version they were
	 * shown, so a newer one still stops the save (see `save_changes`).
	 */
	overwrite?: boolean;
}

/**
 * The editing state of one file, shared by every view of it — a file tab's
 * editor, file-part editors — and kept while none is mounted, like a
 * VS Code text model. Get it with `Diskfiles.get_editor_state`, which creates
 * it on first use and keeps it until the path's last holder lets go while it
 * has nothing to keep (`can_drop`), or the diskfile is removed; views never
 * own it.
 *
 * It holds the file's `DiskfileHistory`, and records changes of the file's
 * content on disk into it (`check_disk_changes`), whether or not an editor
 * shows it — having an editing state keeps a file's content current
 * (see `Diskfiles.upsert`):
 *
 * - The content loads on demand: the views call `Diskfiles.ensure_content`.
 *   Until it lands the editor is read-only, and its first arrival seeds the
 *   history's original state — it's not a change on disk.
 * - The editor shows the selected history entry (`current_content`), or the
 *   disk content when none is selected. A clean editor follows the disk.
 * - Editing keeps the file's one draft (`draft`, in `Diskfiles.drafts`, not
 *   in the history), updated in place and re-dated on each edit. Editing it
 *   back to the disk content drops it. The views list it with the history
 *   (`content_history`, as `draft_entry`). Editing from another entry (an
 *   older state picked from the history) starts a new draft and sets the old
 *   one aside as a discarded-edit entry, so its text stays restorable.
 * - When the disk changes under a draft, or under a picked entry, the edit is
 *   kept and `has_conflict` is set: saving stops until the user chooses to
 *   overwrite (`save_changes({overwrite: true})`) or keep the disk version
 *   (`discard_draft`). Our own save's broadcast never counts — the disk
 *   then holds the edit, which settles it. `save_changes` says how a change
 *   the frontend hasn't heard of yet is caught.
 * - During a conflict the views can show the disk content instead, read-only
 *   (`showing_disk`, `shown_content`), without touching the edit.
 */
export class DiskfileEditorState {
	readonly app: Frontend;
	readonly diskfile: Diskfile;
	/**
	 * The file's history of disk, saved, and discarded states — owned by this
	 * state, disposed with it. Never holds the draft (`draft`).
	 */
	readonly history: DiskfileHistory;

	/** Set by `dispose` — a disposed state takes no edits and saves nothing. */
	#disposed: boolean = $state.raw(false);

	/**
	 * The entry the editor shows: a history entry's id, or the draft's
	 * (`draft_entry`). A clean editor normally has the disk content's own
	 * entry. `null`, or an id no longer in the history, shows the disk content.
	 */
	selected_history_entry_id: Uuid | null = $state.raw(null);

	/**
	 * Whether the selected entry holds text the user typed or picked from the
	 * history, other than the disk's, even while the views show the disk's
	 * (`showing_disk`).
	 */
	content_was_modified_by_user: boolean = $state.raw(false);

	/** The disk content last recorded in the history. */
	last_seen_disk_content: string | null = $state.raw(null);

	/**
	 * The hash of `last_seen_disk_content` (`Diskfile.content_hash`, or the
	 * hash our own save's response returned) — the base a save sends
	 * (`save_changes`). It moves with `last_seen_disk_content`: when new
	 * content lands, and when our own save lands — so a save queued behind it
	 * is based on what it wrote, before the re-read its broadcast starts.
	 * `null` while the content is unknown or came without a hash: seeded from
	 * JSON, or written by a save that recreated the file, until it's read back.
	 */
	last_seen_disk_hash: string | null = $state.raw(null);

	/**
	 * The disk changed while the editor held the user's content (a draft, or a
	 * picked entry), so that content predates what's on disk. Surfaced, and
	 * saving blocked, as `has_conflict` while the editor shows something else
	 * than the disk. Cleared once that content is saved, given up, or written
	 * to disk by another program. A draft is also stale when its `base_hash`
	 * isn't the disk's (`Draft.status`), which `has_conflict` counts too.
	 */
	disk_conflict: boolean = $state.raw(false);

	/**
	 * The user asked to see the disk content during a conflict — see
	 * `showing_disk`. Whatever puts the user's content in the editor has to
	 * clear it (an edit, a history pick, an overwrite), so a later conflict
	 * shows the user's content first.
	 */
	#show_disk: boolean = $state.raw(false);

	/** Whether a `save_changes` write is in flight. */
	saving: boolean = $state.raw(false);

	/** How many saves wait for a read of the file (`save_pending`). */
	#save_waits: number = $state.raw(0);

	/**
	 * Whether a save waits for a read of the file: before it decides whether to
	 * write, or after its write was refused because the disk had changed
	 * (`save_changes`). Busy like `saving`.
	 */
	readonly save_pending: boolean = $derived.by(() => this.#save_waits > 0);

	/**
	 * Why the last save failed or was refused. Cleared when a write starts, and
	 * by `discard_draft` and `reset_view`. A disk change to what the editor shows
	 * also clears `SAVE_ERROR_CHANGED_AGAIN`.
	 */
	save_error: string | null = $state.raw(null);

	/**
	 * The id of a heading the markdown view reveals once it shows this
	 * file's content, then clears — set by following a link with a `#fragment` here from
	 * another file (`Diskfiles.open_path`).
	 */
	markdown_pending_fragment: string | null = $state.raw(null);

	#in_flight_save: InFlightSave | null = null;

	/** The follow-up save queued behind the in-flight write. */
	#queued_save: Promise<boolean> | null = null;

	/** Counts `#drop_save` calls, so a save waiting or in flight can tell its edit was given up. */
	#drops = 0;

	// Basic derived states
	readonly original_content: string | null = $derived.by(() => this.diskfile.content);
	readonly path: DiskfilePath = $derived.by(() => this.diskfile.path);

	/**
	 * The file's draft (`Diskfiles.drafts`), `null` when it has none — and
	 * always for a disposed state, so a throwaway one (`Diskfiles.get_editor_state`
	 * for a stale cell) never shows, saves, or discards the live file's draft.
	 */
	readonly draft: Draft | null = $derived.by(() =>
		this.#disposed ? null : (this.app.diskfiles.drafts.get(this.path) ?? null)
	);

	/**
	 * The draft as a history entry, for the views that list it with the
	 * history (`content_history`) — made from `draft`, never stored. Its id
	 * is the draft's.
	 */
	readonly draft_entry: HistoryEntry | null = $derived.by(() => {
		const { draft } = this;
		if (!draft) return null;
		return {
			id: draft.id,
			created: draft.updated,
			content: draft.text,
			label: HISTORY_LABEL_UNSAVED_EDIT,
			is_disk_change: false,
			is_original_state: false,
			is_discarded_edit: false
		};
	});
	/**
	 * Whether the file is under no open root (`Diskfiles.is_dormant`) — its
	 * project closed with it kept for a draft or a tab. It can't be saved
	 * (`can_save`, `SAVE_ERROR_DORMANT`) until the project is open again.
	 */
	readonly dormant: boolean = $derived.by(() => this.app.diskfiles.is_dormant(this.path));
	/**
	 * Whether the file's content is loaded (see `Diskfile.content_loaded`).
	 * While it isn't — still loading, or not loadable — the editor is
	 * read-only and nothing can be saved, since a save would overwrite a file
	 * nobody has seen.
	 */
	readonly content_loaded: boolean = $derived(this.original_content !== null);
	/** The file's `Diskfile.content_status`. */
	readonly content_status: DiskfileContentStatus = $derived.by(() => this.diskfile.content_status);
	/** Whether the content is on its way (`unrequested` or `loading`). */
	readonly content_loading: boolean = $derived(
		this.content_status === 'unrequested' || this.content_status === 'loading'
	);
	readonly has_changes = $derived.by(() => {
		// an unloaded file has no baseline to differ from, and can't be edited
		if (this.original_content === null) return false;
		return this.current_content !== this.original_content;
	});
	/**
	 * Whether there's anything to save: changes, or a file deleted on disk,
	 * which saving recreates even when the content matches its last state.
	 * Never true when the content isn't loaded, or while the file is
	 * `dormant`. A conflict doesn't make it false (`has_conflict`).
	 */
	readonly can_save: boolean = $derived.by(
		() =>
			this.content_loaded && !this.dormant && (this.has_changes || this.diskfile.deleted_on_disk)
	);
	/**
	 * Whether the editor shows the user's content over a disk change it
	 * predates (see `disk_conflict`). While true, `save_changes` refuses unless
	 * asked to `overwrite`.
	 */
	readonly has_conflict: boolean = $derived(
		(this.disk_conflict || this.draft?.status === 'stale') && this.has_changes
	);
	/**
	 * Whether the views show the disk content rather than the user's
	 * (`shown_content`), read-only, as asked for with `set_showing_disk`. Only
	 * true while `has_conflict` holds and the file is on disk. Never changes
	 * what's saved or sent.
	 */
	readonly showing_disk: boolean = $derived.by(
		() => this.#show_disk && this.has_conflict && !this.diskfile.deleted_on_disk
	);
	/**
	 * The text the views display: `current_content`, or the disk content while
	 * `showing_disk`. Display only — saving and the conflict logic read
	 * `current_content`, a file part the draft.
	 */
	readonly shown_content: string = $derived(
		this.showing_disk ? (this.original_content ?? '') : this.current_content
	);
	/**
	 * Whether the editor takes edits: the content is loaded (`content_loaded`),
	 * the views show the user's content, not the disk's (`showing_disk`), and
	 * this state isn't disposed.
	 */
	readonly can_edit: boolean = $derived(
		this.content_loaded && !this.showing_disk && !this.#disposed
	);

	// History-related derived states
	readonly selected_history_entry: HistoryEntry | null = $derived.by(() => {
		const id = this.selected_history_entry_id;
		if (!id) return null;
		const { draft_entry } = this;
		if (draft_entry?.id === id) return draft_entry;
		return this.history.find_entry_by_id(id) ?? null;
	});
	/** The history with the draft (`draft_entry`) among it, newest first. */
	readonly content_history: Array<HistoryEntry> = $derived.by(() => {
		const { entries } = this.history;
		const { draft_entry } = this;
		if (!draft_entry) return entries;
		const merged = entries.slice();
		let index = 0;
		while (index < merged.length && merged[index]!.created > draft_entry.created) index++;
		merged.splice(index, 0, draft_entry);
		return merged;
	});
	/** The history's entries — every one but the draft. */
	readonly saved_history_entries: Array<HistoryEntry> = $derived.by(() => this.history.entries);
	/** The draft as the one unsaved entry, or none. */
	readonly unsaved_history_entries: Array<HistoryEntry> = $derived(
		this.draft_entry ? [this.draft_entry] : []
	);
	/** The id of the file's draft (and so of `draft_entry`), if it has one. */
	readonly unsaved_edit_entry_id: Uuid | null = $derived(this.draft?.id ?? null);

	readonly has_history = $derived(this.content_history.length > 1);
	readonly has_unsaved_edits: boolean = $derived(this.draft !== null);
	/**
	 * Whether the file is marked modified (the tab's and explorer's ●): it has a
	 * draft, or the editor shows something other than the disk content.
	 */
	readonly dirty: boolean = $derived(this.has_changes || this.has_unsaved_edits);

	// Derived properties for UI state management
	readonly can_clear_history = $derived(this.saved_history_entries.length > 1);
	readonly can_clear_unsaved_edits = $derived(this.unsaved_history_entries.length > 0);

	readonly content_matching_entry_ids: Array<Uuid> = $derived(
		this.content_history
			.filter((entry) => entry.content === this.current_content)
			.map((entry) => entry.id)
	);

	// Length-related calculations
	readonly original_length = $derived.by(() => this.original_content?.length ?? 0);
	readonly current_length = $derived(this.current_content.length);
	readonly length_diff = $derived(this.current_length - this.original_length);
	/**
	 * Percent change in length from the original. Growth from an empty original
	 * reads as 100% (no change reads as 0%).
	 */
	readonly length_diff_percent = $derived(to_diff_percent(this.length_diff, this.original_length));

	// Token-related calculations
	readonly original_token_count = $derived.by(() =>
		this.original_content == null ? 0 : estimate_token_count(this.original_content)
	);
	readonly current_token_count = $derived(estimate_token_count(this.current_content));
	readonly token_diff = $derived(this.current_token_count - this.original_token_count);
	/** Percent change in token count from the original — see `length_diff_percent`. */
	readonly token_diff_percent = $derived(
		to_diff_percent(this.token_diff, this.original_token_count)
	);

	/**
	 * The editor's text: the selected entry's (a history entry, or the
	 * draft), else the disk content. Always `''` when the content isn't
	 * loaded — a draft or earlier text in the history (from before the file
	 * grew past the read limit, say) isn't what's on disk, so the read-only
	 * editor never shows or copies it.
	 *
	 * Setting it applies an edit — see the class docs for how it lands in the
	 * history. Ignored while the editor is read-only (`can_edit`).
	 */
	get current_content(): string {
		if (!this.content_loaded) return '';
		return this.#held_content ?? '';
	}

	set current_content(value: string) {
		if (!this.can_edit) return;
		// an edit lands only on the user's content, so a lapsed request to show the disk ends
		this.#show_disk = false;

		const shown = this.current_content;
		this.content_was_modified_by_user = value !== this.original_content;
		if (value !== shown) this.#apply_edit(value, shown);
	}

	/**
	 * `current_content` without its `''` while the content isn't loaded: the
	 * selected entry's text, else the disk's, `null` when that isn't loaded.
	 */
	get #held_content(): string | null {
		const { selected_history_entry } = this;
		return selected_history_entry ? selected_history_entry.content : this.original_content;
	}

	/**
	 * @param options.throwaway - a state for a cell no longer at its path
	 * (`Diskfiles.get_editor_state`, which disposes it), that sees no draft
	 * from the start, so seeding never shows or drops the live file's draft
	 */
	constructor(options: { app: Frontend; diskfile: Diskfile; throwaway?: boolean }) {
		this.app = options.app;
		this.diskfile = options.diskfile;
		this.history = new DiskfileHistory({ app: this.app, json: { path: this.diskfile.path } });
		// before seeding, so a throwaway never shows — or drops — the live draft
		if (options.throwaway) this.#disposed = true;

		const { content, content_hash } = this.diskfile;
		if (content !== null) this.#seed(content, content_hash);
	}

	/**
	 * Takes the file's first loaded content as its original state — at
	 * construction, or when it lands later (see `check_disk_changes`). A
	 * draft the file already has — it outlived an earlier editing state — is
	 * shown, and weighed against this content by its `base_hash`.
	 */
	#seed(content: string, content_hash: string | null): void {
		this.last_seen_disk_content = content;
		this.last_seen_disk_hash = content_hash;
		const original_id = this.history.add_entry(content, { is_original_state: true }).id;
		const { draft } = this;
		if (draft?.text === content) {
			// the disk holds the draft now — nothing is unsaved
			this.app.diskfiles.drafts.remove(this.path, draft.id);
			this.selected_history_entry_id = original_id;
		} else if (draft) {
			this.selected_history_entry_id = draft.id;
			this.content_was_modified_by_user = draft.text !== content;
		} else {
			this.selected_history_entry_id = original_id;
		}
	}

	/**
	 * Disposes the history. `Diskfiles` owns this state, so nothing else calls
	 * it. The draft stays in `Diskfiles.drafts`, and a disposed state sees no
	 * draft, takes no edits, and saves nothing.
	 */
	dispose(): void {
		this.#disposed = true;
		this.#show_disk = false;
		this.history.dispose();
	}

	/**
	 * Whether dropping this state loses nothing worth keeping, so `Diskfiles` can
	 * drop it, and the file's cell, once nothing holds the file. False while:
	 *
	 * - the file is `dirty`
	 * - a save is in flight or waits on a read
	 * - the history has a discarded edit, which the close dialog's "don't save"
	 *   promises to keep
	 * - a markdown fragment waits to be revealed
	 *
	 * The history's disk and saved entries go with the state. Only the current
	 * disk content comes back, as the file is read again. Not reactive: read when
	 * settling.
	 */
	get can_drop(): boolean {
		return untrack(
			() =>
				!this.dirty &&
				// a save usually leaves the file dirty until its broadcast, but not
				// when the user types back to the disk content meanwhile
				this.#in_flight_save === null &&
				!this.save_pending &&
				this.markdown_pending_fragment === null &&
				!this.history.entries.some((entry) => entry.is_discarded_edit)
		);
	}

	/**
	 * Shows the disk content in the views instead of the user's, or back —
	 * "show disk version" / "show your draft" on the conflict notice. Only
	 * takes effect during a conflict (see `showing_disk`); changes nothing
	 * else — the edit, the history, and what's saved stay as they are.
	 */
	set_showing_disk(showing: boolean): void {
		this.#show_disk = showing && this.has_conflict && !this.diskfile.deleted_on_disk;
	}

	/**
	 * @param content - the edited text
	 * @param shown - what the editor showed before the edit
	 */
	#apply_edit(content: string, shown: string): void {
		const { draft } = this;
		const { drafts } = this.app.diskfiles;

		// typing into the draft updates it — or drops it, once back at the disk content
		if (draft && draft.id === this.selected_history_entry_id) {
			if (content === this.original_content) {
				drafts.remove(this.path, draft.id);
				this.#select_disk_entry();
				this.#clear_conflict_if_settled();
			} else {
				draft.set_text(content);
			}
			return;
		}

		// an edit from another entry that lands on the disk content or the draft shows it
		if (content === this.original_content) {
			this.#select_disk_entry();
			this.#clear_conflict_if_settled();
			return;
		}
		if (draft?.text === content) {
			this.selected_history_entry_id = draft.id;
			return;
		}

		// new text: it becomes the draft, and a previous draft is set aside —
		// even when it matches an older saved state, it's unsaved in this file.
		// It's based on the disk content last seen, as the old one was unless
		// the disk moved under it — then it's stale too, unless it starts from
		// the disk content
		const from_disk = shown === this.original_content;
		const base_hash =
			draft && !from_disk && draft.base_hash !== this.last_seen_disk_hash
				? draft.base_hash
				: this.last_seen_disk_hash;
		if (draft) this.#set_aside_draft(draft);
		this.selected_history_entry_id = drafts.create(this.path, content, base_hash).id;
		// a draft started from the disk content is based on it — any conflict was
		// the set-aside draft's
		if (from_disk) this.disk_conflict = false;
	}

	/**
	 * Keeps `draft`'s text as a discarded-edit entry in the history — under
	 * the draft's id, so a view keeps its row, unless the newest entry already
	 * is that discarded text — and removes the draft.
	 */
	#set_aside_draft(draft: Draft): void {
		// kept through the trim it may cause (it's often the oldest) — the
		// callers move the selection off it right after
		const entry = this.history.add_entry(draft.text, {
			id: draft.id,
			label: HISTORY_LABEL_DISCARDED_EDIT,
			is_discarded_edit: true,
			created: draft.updated,
			keep_id: draft.id
		});
		this.app.diskfiles.drafts.remove(this.path, draft.id);
		if (this.selected_history_entry_id === draft.id) this.selected_history_entry_id = entry.id;
	}

	/** Selects the newest saved entry holding the disk content, or none (showing the disk content). */
	#select_disk_entry(): void {
		const content = this.original_content;
		this.selected_history_entry_id =
			this.history.entries.find((entry) => is_saved_state(entry) && entry.content === content)
				?.id ?? null;
	}

	/**
	 * Drops a save that is queued, or waiting on a read or a rename, for when the
	 * editor gives up the text it was asked to write. One already sent isn't
	 * stopped, and if it fails, sets an error only for a follow-up queued since
	 * (`#set_save_error`).
	 */
	#drop_save(): void {
		this.#queued_save = null;
		this.#drops++;
	}

	#clear_conflict_if_settled(): void {
		if (!this.content_was_modified_by_user && !this.draft) {
			this.disk_conflict = false;
		}
	}

	/**
	 * Records the diskfile's content in the history if it changed on disk
	 * since last seen. `Diskfiles` calls it whenever new content lands, so
	 * the history tracks the disk whether or not an editor shows the file. A
	 * re-read of the same text fills in its hash where none was known, and
	 * settles an edit that equals it, such as one whose save landed while the
	 * content wasn't loaded, unless a save in flight is about to replace that
	 * text.
	 *
	 * The first content to land for a state made before the file loaded seeds
	 * the original state instead: it's the file as first seen, not a change
	 * on disk, so it never reads as a conflict.
	 *
	 * A clean editor moves to the new disk content. An editor showing the
	 * user's content keeps it, and the change becomes a `disk_conflict` —
	 * unless it's that very content (e.g. our own save's broadcast, landing
	 * after an external edit's), which settles the editor, or the content of
	 * the save in flight (our own write, with typing continuing past it).
	 */
	check_disk_changes(): void {
		const { content: disk_content, content_hash } = this.diskfile;
		if (disk_content === null) return;
		if (disk_content === this.last_seen_disk_content) {
			// the same text is the same bytes, so the same hash — taken when none
			// was known, for content seeded without a read, and by a draft based on it
			if (this.last_seen_disk_hash === null && content_hash !== null) {
				const { draft } = this;
				if (draft && draft.base_hash === null) draft.base_hash = content_hash;
				this.last_seen_disk_hash = content_hash;
			}
			// a save in flight is about to replace this text, so an edit back to it stays an edit
			if (this.#in_flight_save && this.#in_flight_save.content !== disk_content) return;
			// our own save may have moved `last_seen_disk_content` without settling an
			// edit that the disk is now read to hold
			const { draft } = this;
			if (draft?.text === disk_content) {
				const shown = draft.id === this.selected_history_entry_id;
				this.app.diskfiles.drafts.remove(this.path, draft.id);
				if (shown) this.#select_disk_entry();
			}
			if (this.current_content === disk_content) this.content_was_modified_by_user = false;
			return;
		}
		// never loaded until now (nothing can be edited before), so nothing to weigh it against
		if (this.last_seen_disk_content === null && this.history.entries.length === 0) {
			this.#seed(disk_content, content_hash);
			return;
		}
		this.last_seen_disk_content = disk_content;
		this.last_seen_disk_hash = content_hash;

		const { history, draft } = this;
		const own_write = this.#in_flight_save?.content === disk_content;
		let disk_entry: HistoryEntry;
		if (draft?.text === disk_content) {
			// the draft is on disk now — it's the disk state
			disk_entry = history.add_entry(disk_content, {
				id: draft.id,
				is_disk_change: true,
				label: HISTORY_LABEL_DISK_CHANGE,
				created: draft.updated,
				keep_id: this.selected_history_entry_id
			});
			this.app.diskfiles.drafts.remove(this.path, draft.id);
			if (this.selected_history_entry_id === draft.id) {
				this.selected_history_entry_id = disk_entry.id;
			}
		} else {
			// our own write landing, with typing continued past it: the draft is
			// based on what it wrote
			if (draft && own_write) draft.base_hash = content_hash;
			const newest_saved = history.entries.find(is_saved_state);
			if (newest_saved?.content === disk_content) {
				newest_saved.is_disk_change = true;
				disk_entry = newest_saved;
			} else {
				disk_entry = history.add_entry(disk_content, {
					is_disk_change: true,
					label: HISTORY_LABEL_DISK_CHANGE,
					keep_id: this.selected_history_entry_id
				});
			}
		}

		if (this.current_content === disk_content) {
			// the editor already shows what's now on disk, so nothing is unsaved in it
			if (!this.selected_history_entry) this.selected_history_entry_id = disk_entry.id;
			this.content_was_modified_by_user = false;
			// a refused overwrite's error no longer holds — the disk has what it would have written
			if (this.save_error === SAVE_ERROR_CHANGED_AGAIN) this.save_error = null;
		} else if (!this.content_was_modified_by_user) {
			this.selected_history_entry_id = disk_entry.id;
		}
		// our own write landing (typing may have continued past it) resolves any
		// conflict; any other change leaves the user's content — shown, or a draft
		// viewed away from — predating the disk
		this.disk_conflict = !own_write && (this.content_was_modified_by_user || this.draft !== null);
	}

	/**
	 * Saves what the editor shows (`current_content`) to disk. History,
	 * selection, and the modified flag change only once the write succeeds.
	 * Never rejects. When it returns `false`, `save_error` usually says why.
	 * Exceptions include a conflict (`has_conflict`), which its notice tells,
	 * and nothing to save (`can_save`).
	 *
	 * One save runs at a time. Saving while a write is in flight queues a single
	 * follow-up that writes whatever the editor holds once the first settles,
	 * skipped if that write failed. Repeat calls share the follow-up with the
	 * options of the call that queued it, so an `overwrite` asked for behind a
	 * queued plain save is lost. A save still queued, or waiting on a read or a
	 * rename, is dropped if the editor gives up what it showed (such as by
	 * `discard_draft`). If the editor or the disk moves on while the write is in
	 * flight, the saved content is recorded in history without taking over the
	 * editor.
	 *
	 * What keeps a save from writing over a change nobody has seen:
	 *
	 * - A change on disk arrives as metadata and its content by a read, so a
	 *   save waits for a read in flight or queued (`Diskfiles.pending_read`).
	 *   If a re-read failed, keeping the old content (`content_error`), the save
	 *   retries it once, and a second failure refuses the save. A save of a file
	 *   deleted on disk skips the retry. So does an `overwrite`, unless it was
	 *   asked for before the read failed, of a version with no hash yet.
	 * - The write carries the hash of the disk content it's based on
	 *   (`last_seen_disk_hash`), and the backend refuses it if the file no
	 *   longer holds that. The file is then read again, so the change shows as a
	 *   conflict. Content that came without a read has no hash, and is written
	 *   unchecked.
	 * - A file deleted on disk is created exclusively, refused if anything is at
	 *   the path.
	 *
	 * `save_pending` is true during those reads.
	 *
	 * An `overwrite` is checked against the disk version shown when it's asked
	 * for, so a newer one refuses it (`SAVE_ERROR_CHANGED_AGAIN`), even one read
	 * while it waits for a read or a rename. After a failed re-read
	 * (`content_error`) of a file still on disk, there's no version the user can
	 * trust as shown, so an `overwrite` asked for then carries no hash. One
	 * queued behind a save in flight counts as asked for when it runs.
	 *
	 * @returns whether the content was written — for a follow-up dropped while
	 * queued, or with nothing left to write, whether the in-flight save
	 * succeeded, and for a save refused because the disk moved on, whether the
	 * disk now holds what it would have written
	 */
	save_changes(options?: DiskfileSaveOptions): Promise<boolean> {
		// an overwrite is of the version shown now, whatever lands while it waits
		return this.#save_changes(options, this.#to_overwrite_base(options));
	}

	/**
	 * `save_changes`, with an overwrite's base taken when it was asked for
	 * (`null` when it isn't an overwrite). A queued follow-up takes a
	 * new one when it runs.
	 */
	#save_changes(
		options: DiskfileSaveOptions | undefined,
		overwrite_base: OverwriteBase | null
	): Promise<boolean> {
		// a rename in flight: save once it settles, wherever the file is then — never to the name
		// it's leaving
		const renaming = this.app.diskfiles.pending_rename(this.diskfile.path);
		if (renaming) {
			const drops = this.#drops;
			return renaming.then(() =>
				this.#drops === drops ? this.#save_changes(options, overwrite_base) : false
			);
		}
		// choosing to overwrite shows the content being written
		if (options?.overwrite) this.#show_disk = false;
		if (this.#disposed) return Promise.resolve(false);
		// the daemon would refuse it — its project isn't open
		if (this.dormant) {
			this.save_error = SAVE_ERROR_DORMANT;
			return Promise.resolve(false);
		}
		// never write over a file whose content isn't loaded
		// (`Diskfiles.update` refuses it too)
		if (!this.content_loaded) {
			this.save_error = `not saved — ${to_diskfile_unloaded_message(this.diskfile)}`;
			return Promise.resolve(false);
		}
		const in_flight = this.#in_flight_save;
		if (in_flight) {
			if (this.#queued_save) return this.#queued_save;
			// cleared as soon as the in-flight save settles (it never rejects),
			// so a save issued during the follow-up queues a fresh one
			const queued: Promise<boolean> = in_flight.saving.then((ok) => {
				const dropped = this.#queued_save !== queued;
				if (!dropped) this.#queued_save = null;
				if (!ok) return false;
				// the edit it would have written was given up meanwhile
				if (dropped) return true;
				// nothing typed since — the in-flight save already wrote it
				if (this.#held_content === in_flight.content) return true;
				// a file gone dormant or unloaded meanwhile refuses the follow-up, saying so
				if (this.dormant || !this.content_loaded) return this.save_changes(options);
				if (!this.can_save) {
					// matches the disk as last read — settled, unless that's from before the save
					// that just landed, whose text isn't read back yet
					if (this.current_content === this.last_seen_disk_content) return true;
					return this.#save_after_read(
						this.app.diskfiles.read_again(this.diskfile),
						options,
						this.#to_overwrite_base(options)
					);
				}
				return this.save_changes(options);
			});
			this.#queued_save = queued;
			return queued;
		}
		// a change on disk was reported and its content is still on the way, or
		// the last read failed — decide once it's checked, so a save can't write
		// over a change it hasn't seen
		const pending_read = this.app.diskfiles.pending_read(this.diskfile);
		if (pending_read || this.#must_check_failed_read(overwrite_base)) {
			return this.#save_after_read(pending_read, options, overwrite_base);
		}
		if (!this.can_save) return Promise.resolve(false);
		if (this.has_conflict && !options?.overwrite) return Promise.resolve(false);
		// no hash for the backend to check, so a version read since the overwrite was
		// asked for is caught here — a deleted file's save is an exclusive create, which
		// replaces nothing
		const unhashed = overwrite_base?.hash === null && !overwrite_base.forced;
		if (
			unhashed &&
			!this.diskfile.deleted_on_disk &&
			overwrite_base.content !== this.last_seen_disk_content
		) {
			this.save_error = SAVE_ERROR_CHANGED_AGAIN;
			return Promise.resolve(false);
		}

		// registered before the write starts — a write that throws synchronously
		// settles `#save` before it returns, and its cleanup must find the entry
		const in_flight_save: InFlightSave = {
			content: this.current_content,
			overwrite: !!options?.overwrite,
			create: this.diskfile.deleted_on_disk,
			// the same version may have been read back since, bringing its hash
			expected_hash:
				overwrite_base && !unhashed ? overwrite_base.hash : this.#to_expected_hash(options),
			saving: Promise.resolve(false)
		};
		this.#in_flight_save = in_flight_save;
		in_flight_save.saving = this.#save(in_flight_save);
		return in_flight_save.saving;
	}

	/**
	 * What an `overwrite` asked for now is checked against, `null` for any other
	 * save. A deleted file's save is an exclusive create, which doesn't use it
	 * (`InFlightSave.create`), but the file can be back before the save runs.
	 */
	#to_overwrite_base(options: DiskfileSaveOptions | undefined): OverwriteBase | null {
		if (!options?.overwrite) return null;
		const forced = this.diskfile.content_error !== null && !this.diskfile.deleted_on_disk;
		return {
			hash: forced ? null : this.last_seen_disk_hash,
			content: this.last_seen_disk_content,
			forced
		};
	}

	/**
	 * The hash a save sends as its base (`InFlightSave.expected_hash`): the
	 * last disk content seen, which is what `has_conflict` weighs the edit
	 * against and what a conflict shows — an uncovered file's
	 * (`Diskfile.uncovered`) included, since it may still be on disk. `null` when
	 * no hash is known.
	 */
	#to_expected_hash(options: DiskfileSaveOptions | undefined): string | null {
		// an overwrite is of the version shown, whose hash this state has or not
		if (options?.overwrite) return this.last_seen_disk_hash;
		// a draft made before this state, on content this state saw without a
		// hash, still sends the base it was made on
		return this.last_seen_disk_hash ?? this.draft?.base_hash ?? null;
	}

	/**
	 * Whether the file's last read failed (`content_error`) with the old
	 * content kept, so the disk may hold a change that never arrived — a save
	 * checks first, unless the file is deleted on disk (writing recreates it,
	 * over nothing) or it's an `overwrite` that's forced or has a hash for the
	 * backend to check.
	 */
	#must_check_failed_read(overwrite_base: OverwriteBase | null): boolean {
		return (
			this.diskfile.content_error !== null &&
			!this.diskfile.deleted_on_disk &&
			(!overwrite_base || (overwrite_base.hash === null && !overwrite_base.forced))
		);
	}

	/**
	 * Sets `save_error`, unless the save's edit was given up (`#drop_save`) since
	 * `#drops` was `drops`. A follow-up queued since is skipped by the failure, so
	 * the error is then set for it.
	 */
	#set_save_error(drops: number, error: string | null): void {
		if (this.#drops === drops || this.#queued_save) this.save_error = error;
	}

	/**
	 * Waits for `pending_read`, retries a failed read once if
	 * `#must_check_failed_read` says to (`Diskfiles.read_again`), then decides
	 * again from the top (`#save_changes`), keeping the overwrite's base. A save
	 * dropped during the wait returns `false`.
	 */
	async #save_after_read(
		pending_read: Promise<void> | null,
		options: DiskfileSaveOptions | undefined,
		overwrite_base: OverwriteBase | null
	): Promise<boolean> {
		const drops = this.#drops;
		this.#save_waits++;
		try {
			if (pending_read) await pending_read;
			// a file gone dormant during either wait is refused below, saying so —
			// not as a failed read
			if (!this.dormant && this.#must_check_failed_read(overwrite_base)) {
				// a save is an explicit ask, so the failed read gets one more try
				await this.app.diskfiles.read_again(this.diskfile);
				const error = this.diskfile.content_error;
				if (error !== null && !this.dormant) {
					this.#set_save_error(
						drops,
						this.#is_read_missing()
							? this.#settle_missing()
							: `not saved — couldn't check the file on disk: ${error}`
					);
					return false;
				}
			}
		} finally {
			this.#save_waits--;
		}
		if (this.#drops !== drops) return false;
		return this.#save_changes(options, overwrite_base);
	}

	/**
	 * Whether the file's last read failed because it's gone from disk — its
	 * delete not reported yet. Read from the error's reason, not its message.
	 */
	#is_read_missing(): boolean {
		return this.diskfile.content_error_reason === ERROR_PATH_NOT_FOUND;
	}

	/**
	 * Saves the draft — "save" when closing a tab, "overwrite with your draft" on a
	 * conflict — whatever history entry the editor shows: it shows the draft
	 * first, then saves as `save_changes` does. Without a draft, saves what the
	 * editor shows.
	 */
	save_draft(options?: DiskfileSaveOptions): Promise<boolean> {
		const { draft } = this;
		if (draft && draft.id !== this.selected_history_entry_id) {
			this.set_content_from_history(draft.id);
		}
		return this.save_changes(options);
	}

	async #save(in_flight_save: InFlightSave): Promise<boolean> {
		const { diskfile, history } = this;
		const content_to_save = in_flight_save.content;
		const draft_at_start = this.draft;
		const last_seen_at_start = this.last_seen_disk_content;
		const started = Date.now();
		const drops = this.#drops;

		this.save_error = null;
		this.saving = true;
		// a thrown write (e.g. the transport failing) is a failed save like any
		// other — reported through `save_error`, never a rejection
		let error_message: string | null = null;
		// refused because the disk isn't what the save assumed: changed under
		// an update, or there after all under a create
		let refused = false;
		let written_hash: string | null = null;
		try {
			if (in_flight_save.create) {
				const result = await this.app.diskfiles.create_exclusive(diskfile.path, content_to_save);
				if (!result.ok) {
					error_message = result.error.message;
					const { reason } = (result.error.data ?? {}) as { reason?: unknown };
					refused = reason === ERROR_ALREADY_EXISTS;
				}
			} else {
				const result = await this.app.diskfiles.update(
					diskfile.path,
					content_to_save,
					in_flight_save.expected_hash
				);
				if (result.ok) {
					written_hash = result.value.hash;
				} else {
					error_message = result.error.message;
					const { reason } = (result.error.data ?? {}) as { reason?: unknown };
					refused = reason === ERROR_DISK_CHANGED;
				}
			}
		} catch (error) {
			console.error('[DiskfileEditorState] save threw:', error);
			error_message = to_error_message(error, 'save failed');
		} finally {
			this.saving = false;
			if (this.#in_flight_save === in_flight_save) this.#in_flight_save = null;
		}

		if (refused) return this.#follow_refused_save(in_flight_save, drops);
		if (error_message !== null) {
			this.#set_save_error(drops, error_message);
			// no write is about to replace the disk's text now, so an edit back to it settles —
			// skipped while `content` is from before an earlier save, not read back yet
			if (diskfile.content === this.last_seen_disk_content) this.check_disk_changes();
			return false;
		}
		this.save_error = null;
		// the write recreated a file deleted on disk — it's no longer held for a
		// draft or a tab, even before the `add` broadcast arrives (or out of the
		// index, if none will)
		if (in_flight_save.create) this.app.diskfiles.settle_recreated(diskfile);

		// a disk change other than this save landed while in flight — the disk no
		// longer holds the saved content, and `check_disk_changes` already recorded it
		const disk_moved_on =
			this.last_seen_disk_content !== last_seen_at_start && diskfile.content !== content_to_save;

		// nothing moved while in flight, so the editor settles on the saved content —
		// not while it's unloaded: another program may have replaced what was saved, so
		// an edit still selected is kept until the file is read back (`check_disk_changes`)
		const settled =
			!disk_moved_on && this.content_loaded && this.current_content === content_to_save;

		// the draft saved is done with, if it still holds exactly that content —
		// not if it was edited since, a disk change already claimed it, or the
		// editor still shows it without settling on the save
		if (
			draft_at_start &&
			this.draft === draft_at_start &&
			draft_at_start.text === content_to_save &&
			(settled || this.selected_history_entry_id !== draft_at_start.id)
		) {
			this.app.diskfiles.drafts.remove(this.path, draft_at_start.id);
		}

		// dated to when the save was issued, so it sorts below later disk changes;
		// deduped by `add_entry` when a disk-change entry for it is already newest
		const saved_entry =
			disk_moved_on &&
			history.entries.some((entry) => is_saved_state(entry) && entry.content === content_to_save)
				? null
				: history.add_entry(content_to_save, {
						created: started,
						keep_id: this.selected_history_entry_id
					});

		if (!disk_moved_on) {
			this.last_seen_disk_content = content_to_save;
			this.last_seen_disk_hash = written_hash;
			// the disk holds what was saved, so nothing edited predates it — a
			// draft left (typed past the save) is based on it
			this.disk_conflict = false;
			const { draft } = this;
			if (draft) draft.base_hash = written_hash;
		}

		if (settled && saved_entry) {
			this.content_was_modified_by_user = false;
			this.selected_history_entry_id = saved_entry.id;
		}

		// a create answers no hash, so the file is read back for the base the
		// next save sends — a save meanwhile waits on the read (`pending_read`)
		if (in_flight_save.create) void this.app.diskfiles.read_again(diskfile);

		return true;
	}

	/**
	 * Follows a save the backend refused because the disk isn't what it
	 * assumed — nothing was written, and the edit is left as it is: an update
	 * whose file no longer holds the content it was based on (`disk_changed`),
	 * or a create of a file deleted on disk that's there after all, or there
	 * again (`already_exists`). That one is on disk but out of the index as
	 * far as anything here knows, so it's flagged `uncovered` — later saves
	 * update it, checked against what's read now. Reads the file again
	 * (`Diskfiles.read_again`, `save_pending` meanwhile), so the change lands
	 * like any other: a conflict under the user's content, whose notice then
	 * says why (no `save_error`), or the editor settling if the disk now holds
	 * what was being saved.
	 *
	 * A refused `overwrite` sets `save_error` even then: the user asked to
	 * write, and the conflict's notice alone would read as if nothing happened.
	 * An edit given up since the save was sent leaves no error, unless a
	 * follow-up was queued since.
	 *
	 * @returns whether the disk now holds what the save would have written
	 */
	async #follow_refused_save(refused: InFlightSave, drops: number): Promise<boolean> {
		const { diskfile } = this;
		const content_to_save = refused.content;
		if (refused.create && diskfile.deleted_on_disk) {
			// in an unfocused repo this flags it `uncovered` where `#release`
			// would leave it unflagged — harmless, a refocus snapshot clears it
			this.app.diskfiles.set_deleted_on_disk(diskfile, false);
			this.app.diskfiles.set_uncovered(diskfile, true);
		}
		this.#save_waits++;
		try {
			await this.app.diskfiles.read_again(diskfile);
		} finally {
			this.#save_waits--;
		}
		if (diskfile.deleted_on_disk) {
			this.#set_save_error(drops, SAVE_ERROR_RECREATES);
			return false;
		}
		if (diskfile.content_error !== null) {
			this.#set_save_error(
				drops,
				this.#is_read_missing()
					? this.#settle_missing()
					: `not saved — the file changed on disk, and reading it again failed: ${diskfile.content_error}`
			);
			return false;
		}
		if (diskfile.content === null) {
			this.#set_save_error(drops, `not saved — ${to_diskfile_unloaded_message(diskfile)}`);
			return false;
		}
		if (diskfile.content === content_to_save) return true;
		if (this.has_conflict) {
			this.#set_save_error(drops, refused.overwrite ? SAVE_ERROR_CHANGED_AGAIN : null);
		} else if (refused.create) {
			this.#set_save_error(drops, 'not saved — the file is on disk again, shown now');
		} else {
			this.#set_save_error(drops, 'not saved — the file changed on disk while saving; save again');
		}
		return false;
	}

	/**
	 * The `save_error` for a save whose read found the file gone
	 * (`#is_read_missing`). A file in the index is left as it is — its delete
	 * is on the way. An uncovered one (`Diskfile.uncovered`) gets no delete
	 * from anywhere, nor does one held in an unfocused repo
	 * (`Diskfiles.is_in_unfocused_repo`, kept unflagged), so either is
	 * flagged `deleted_on_disk` here, and saving again recreates it —
	 * exclusively, so that's safe even if it reappears first.
	 */
	#settle_missing(): string {
		if (!this.diskfile.uncovered && !this.app.diskfiles.is_in_unfocused_repo(this.diskfile.path)) {
			return SAVE_ERROR_DELETED_ON_DISK;
		}
		this.app.diskfiles.set_deleted_on_disk(this.diskfile, true);
		return SAVE_ERROR_RECREATES;
	}

	/**
	 * Drops the edit in favor of the disk — "keep the disk version" on a conflict,
	 * "don't save" on closing a tab: shows the disk content, setting the draft
	 * aside as a discarded-edit entry so its text stays in the history (until
	 * the history caps or a clear drop it). A file out of the index, kept for
	 * the draft with no tab, is then forgotten
	 * (`Diskfiles.release_if_unneeded`), disposing this state.
	 */
	discard_draft(): void {
		this.#drop_save();
		const { draft } = this;
		if (draft) this.#set_aside_draft(draft);
		this.#select_disk_entry();
		this.content_was_modified_by_user = false;
		this.disk_conflict = false;
		this.save_error = null;
		this.app.diskfiles.release_if_unneeded(this.diskfile.path);
	}

	/**
	 * Resets what the editor shows when the file's last tab closes, so reopening
	 * it shows the draft if there is one, else the disk content. Also drops a
	 * heading still waiting to be revealed (`markdown_pending_fragment`).
	 */
	reset_view(): void {
		this.#show_disk = false;
		this.markdown_pending_fragment = null;
		const { draft } = this;
		const held = this.#held_content;
		if (draft) {
			this.selected_history_entry_id = draft.id;
		} else {
			this.#select_disk_entry();
		}
		// now showing other text than the save was asked to write
		if (this.#held_content !== held) this.#drop_save();
		// not `current_content`, whose `''` while unloaded would mark a clean file modified
		this.content_was_modified_by_user = this.#held_content !== this.original_content;
		this.#clear_conflict_if_settled();
		this.save_error = null;
	}

	/**
	 * Shows history entry `id`, or the draft by its id, in the editor, ending
	 * any `showing_disk`. An unknown id does nothing. The draft stays as it is:
	 * editing the entry is what starts a new one.
	 */
	set_content_from_history(id: Uuid): void {
		const entry =
			this.draft_entry?.id === id ? this.draft_entry : this.history.find_entry_by_id(id);
		if (!entry) return;
		this.#show_disk = false;
		this.selected_history_entry_id = id;
		this.content_was_modified_by_user = entry.content !== this.original_content;
		this.#clear_conflict_if_settled();
	}

	/**
	 * Clears the history, discarded edits included, down to one entry, which
	 * becomes the original state: the newest saved entry holding the disk
	 * content, else a new one. If the content isn't loaded, the newest saved
	 * entry is kept instead. A selection it removes moves to the entry kept. The
	 * draft stays.
	 */
	clear_history(): void {
		const { history } = this;
		if (history.entries.length <= 1) return;

		const held = this.#held_content;
		const disk_content = this.original_content;
		const saved = history.entries.filter(is_saved_state);
		// not just the newest saved entry: an older state would show as a change to save
		const disk_entry =
			saved.find((entry) => entry.content === disk_content) ??
			(disk_content === null
				? (saved[0] ?? null)
				: history.add_entry(disk_content, { is_original_state: true }));
		if (disk_entry) disk_entry.is_original_state = true;
		// already sorted newest first; the draft isn't in the history
		history.entries = history.entries.filter((entry) => entry === disk_entry);

		if (!this.selected_history_entry) {
			this.selected_history_entry_id = disk_entry?.id ?? null;
			// now showing other text than the save was asked to write
			if (this.#held_content !== held) this.#drop_save();
			this.content_was_modified_by_user = this.has_changes;
		}
	}

	/**
	 * Deletes the draft, keeping no entry of it in the history, unlike
	 * `discard_draft`. If the editor showed the draft, it now shows the disk
	 * content. A file out of the index with no tab is then forgotten
	 * (`Diskfiles.release_if_unneeded`), disposing this state.
	 */
	clear_unsaved_edits(): void {
		const { draft } = this;
		const selected_unsaved = !!draft && this.selected_history_entry_id === draft.id;
		if (draft) this.app.diskfiles.drafts.remove(this.path, draft.id);
		if (selected_unsaved) {
			this.#drop_save();
			this.#select_disk_entry();
			this.content_was_modified_by_user = false;
		}
		this.#clear_conflict_if_settled();
		this.app.diskfiles.release_if_unneeded(this.diskfile.path);
	}
}
