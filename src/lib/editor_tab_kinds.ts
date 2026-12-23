/**
 * What each kind of editor tab does that the group strip doesn't know
 * about — what it holds while open, what it asks before closing, and how it
 * reads in the strip. The components each kind renders with are
 * `editor_tab_views.ts`'s, kept apart so the cells here import no Svelte
 * component.
 *
 * @module
 */

import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { TabAddress, TabCloseChoice } from './action_specs.ts';
import type { Frontend } from './frontend.svelte.ts';
import {
	DISKFILE_DORMANT_LABEL,
	DISKFILE_UNCOVERED_LABEL,
	to_diskfile_absence_text,
	to_home_path
} from './diskfile_helpers.ts';
import { VIEWS } from './views.ts';
import { format_terminal_status } from './terminal_panel.ts';

/**
 * What a kind's `resolve_close` reports: done, or why a save failed, with
 * `conflict` when it's because the file changed on disk.
 */
export type EditorTabCloseAnswer = { ok: true } | { ok: false; message: string; conflict: boolean };

/** A marker shown after a tab's label — `(deleted)`, `●`. */
export interface EditorTabMarker {
	readonly text: string;
	/** A class for its color, if any. */
	readonly class?: string;
}

/** How a tab reads in the strip — see `EditorTabKind.present`. */
export interface EditorTabPresentation {
	/** The label shown, truncated first. */
	readonly label: string;
	/** The tooltip, when there's more to say than the label. */
	readonly title: string | undefined;
	/** The tab's state in words, for the accessible name: `''` when there's nothing to say. */
	readonly status: string;
	/**
	 * Whether the label is struck through: what the tab shows is gone (a
	 * file deleted on disk, a deleted chat, a view's missing thing), or a file
	 * out of reach (`to_diskfile_absence_text`).
	 */
	readonly struck: boolean;
	readonly markers: ReadonlyArray<EditorTabMarker>;
}

/** One kind of tab's behavior, for an address of that kind. */
export interface EditorTabKind<TAddress extends TabAddress> {
	/** Holds what the tab shows, for `holder` (the tab), while the tab is open. */
	readonly hold: (app: Frontend, address: TAddress, holder: object) => void;
	/** Lets go of what `hold` held. */
	readonly release: (app: Frontend, address: TAddress, holder: object) => void;
	/** Called when a group has no tab at `address` left — the kind checks the other groups. */
	readonly detached: (app: Frontend, address: TAddress) => void;
	/**
	 * The id of what a close has to ask the user about first, such as a file's
	 * draft, `null` to close at once.
	 */
	readonly close_question: (app: Frontend, address: TAddress) => Uuid | null;
	/**
	 * Answers `close_question` — saves or discards what it asked about — so
	 * the editor area can close the tab (`EditorArea.resolve_close`): at
	 * once when it can (a discard), so the tab closes in the same call, a
	 * promise when it waits (a save); `null` when there's nothing to answer
	 * for.
	 */
	readonly resolve_close: (
		app: Frontend,
		address: TAddress,
		choice: Exclude<TabCloseChoice, 'keep' | 'cancel'>
	) => EditorTabCloseAnswer | Promise<EditorTabCloseAnswer> | null;
	/** How the tab reads in the strip. Reactive: called in a `$derived`. */
	readonly present: (app: Frontend, address: TAddress) => EditorTabPresentation;
}

/** Every tab kind's behavior, by `kind`. */
export type EditorTabKinds = {
	readonly [K in TabAddress['kind']]: EditorTabKind<Extract<TabAddress, { kind: K }>>;
};

const noop = (): void => {};

/** How a tab whose thing is gone reads: struck through, with `title` saying why. */
const present_missing = (label: string, title: string): EditorTabPresentation => ({
	label,
	title,
	status: 'not found',
	struck: true,
	markers: []
});

export const EDITOR_TAB_KINDS: EditorTabKinds = {
	file: {
		// an open tab holds its file's cell (`Diskfiles.acquire`) until it closes
		hold: (app, { path }, holder) => {
			app.diskfiles.acquire(path, holder);
		},
		release: (app, { path }, holder) => {
			app.diskfiles.release(path, holder);
		},
		// a file open in another group — another project's workspace under a nested root — isn't
		detached: (app, { path }) => {
			if (!app.editor.has_file_tab(path)) app.diskfiles.handle_diskfile_detached(path);
		},
		// asked only as the file's last tab closes, like VS Code — another group showing it keeps
		// the draft in sight, so closing this one loses nothing
		close_question: (app, { path }) =>
			app.editor.count_file_tabs(path) > 1 ? null : (app.diskfiles.drafts.get(path)?.id ?? null),
		resolve_close: (app, { path }, choice) => {
			const editor_state = app.diskfiles.get_editor_state_at(path);
			if (!editor_state) return null;
			if (choice === 'discard') {
				editor_state.discard_draft();
				return { ok: true };
			}
			// the draft, even if the editor shows an older entry
			return editor_state.save_draft().then((saved): EditorTabCloseAnswer =>
				saved
					? { ok: true }
					: {
							ok: false,
							conflict: editor_state.has_conflict,
							message: editor_state.has_conflict
								? 'changed on disk since you edited it — overwrite or keep the disk version in the editor first'
								: (editor_state.save_error ?? 'not saved')
						}
			);
		},
		present: (app, { path }) => {
			const diskfile = app.diskfiles.peek(path);
			if (!diskfile) {
				// no file here: the body says why, once `Diskfiles.check_absent` has asked
				const label = to_home_path(path, app.home_dir);
				const absence = app.diskfiles.absent.get(path);
				if (!absence) return { label, title: undefined, status: '', struck: false, markers: [] };
				const { status, struck } = to_diskfile_absence_text(absence);
				return { label, title: `${label} — ${status}`, status, struck, markers: [] };
			}
			const editor_state = app.diskfiles.get_editor_state(diskfile);
			const dirty = editor_state.dirty;
			const conflict = editor_state.has_conflict;
			const label = diskfile.path_label;
			const deleted_on_disk = diskfile.deleted_on_disk;
			const uncovered = diskfile.uncovered;
			const dormant = editor_state.dormant;
			// the accessible name carries the status the markers and strikethrough show
			const status = [
				deleted_on_disk && 'deleted on disk',
				dormant ? DISKFILE_DORMANT_LABEL : uncovered && DISKFILE_UNCOVERED_LABEL,
				conflict ? 'unsaved changes, changed on disk' : dirty && 'unsaved changes'
			]
				.filter(Boolean)
				.join(', ');
			const markers: Array<EditorTabMarker> = [];
			if (deleted_on_disk) markers.push({ text: '(deleted)', class: 'color_c_60' });
			else if (dormant) markers.push({ text: '(project closed)', class: 'text_50' });
			else if (uncovered) markers.push({ text: '(not indexed)', class: 'text_50' });
			if (dirty) markers.push(conflict ? { text: '●', class: 'color_c_50' } : { text: '●' });
			return {
				label,
				title: deleted_on_disk
					? `${label} — deleted on disk${dirty ? ', has unsaved edits' : ''}`
					: uncovered || dormant
						? `${label} — ${dormant ? DISKFILE_DORMANT_LABEL : DISKFILE_UNCOVERED_LABEL}${dirty ? ', has unsaved edits' : ''}`
						: conflict
							? `${label} — changed on disk since you edited it`
							: dirty
								? `${label} — unsaved changes`
								: undefined,
				status,
				struck: deleted_on_disk,
				markers
			};
		}
	},
	// a chat is the app's, not the tab's: nothing to hold or ask, and a deleted one's tab says so
	chat: {
		hold: noop,
		release: noop,
		detached: noop,
		close_question: () => null,
		resolve_close: () => null,
		present: (app, { id }) => {
			const chat = app.chats.items.by_id.get(id);
			if (!chat) return present_missing('[deleted chat]', 'this chat was deleted');
			return { label: chat.name, title: undefined, status: '', struck: false, markers: [] };
		}
	},
	// a terminal is the app's, and its process outlives the tab: closing it sends the terminal
	// back to the panel (`Terminals.in_panel`), so nothing to hold or ask
	terminal: {
		hold: noop,
		release: noop,
		detached: noop,
		close_question: () => null,
		resolve_close: () => null,
		present: (app, { id }) => {
			const terminal = app.terminals.items.get(id);
			if (!terminal) return present_missing('[ended terminal]', 'this terminal isn’t running here');
			const label = terminal.display_label;
			if (terminal.status === 'running') {
				return { label, title: undefined, status: '', struck: false, markers: [] };
			}
			const status = format_terminal_status(terminal);
			return {
				label,
				title: `${label} — ${status}`,
				status,
				struck: false,
				// the status's word alone: the tooltip and accessible name carry its exit code
				markers: [{ text: `(${terminal.status})`, class: 'text_50' }]
			};
		}
	},
	// a view shows the app's state, so it holds nothing; one by `id` names its thing
	view: {
		hold: noop,
		release: noop,
		detached: noop,
		close_question: () => null,
		resolve_close: () => null,
		present: (app, address) => {
			const { label } = VIEWS[address.view];
			const { id } = address;
			if (id === undefined) {
				return { label, title: undefined, status: '', struck: false, markers: [] };
			}
			const name =
				address.view === 'prompts'
					? app.prompts.items.by_id.get(id as Uuid)?.name
					: address.view === 'models'
						? app.models.find_by_name(id)?.name
						: address.view === 'providers'
							? app.providers.find_by_name(id)?.name
							: undefined;
			if (name === undefined) {
				return present_missing(`[no ${label} ${id}]`, `${label}: nothing named ${id}`);
			}
			return { label: name, title: `${label}: ${name}`, status: '', struck: false, markers: [] };
		}
	}
};

/** The behavior of `address`'s kind. */
export const to_editor_tab_kind = <TAddress extends TabAddress>(
	address: TAddress
): EditorTabKind<TAddress> => EDITOR_TAB_KINDS[address.kind] as unknown as EditorTabKind<TAddress>;
