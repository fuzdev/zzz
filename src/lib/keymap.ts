/**
 * The workbench's keymap: each global chord as data — the chord, the intent
 * it calls, and where it applies — run by one handler in the capture phase
 * on `window` (`Dashboard`), so it wins over whatever has focus. Ctrl+K and
 * Ctrl+Space toggle the command palette, backtick the nav, Ctrl+B the
 * sidebar, `~` the auxbar, Ctrl+J the panel, and Ctrl+backtick the terminal;
 * Ctrl+Q closes the selected tab and Ctrl+Shift+Q reopens the last closed
 * one, outside a text field; Ctrl+backslash splits the editor right and
 * Ctrl+1, Ctrl+2, and Ctrl+3 focus the first three editor groups — left to
 * the browser, whose tab switch they are, where there's no such group to
 * focus or only one. Ctrl+S (and Cmd+S, Shift held neither) saves the
 * active group's selected file tab — left to an editor that saves itself
 * (`is_save_shortcut_target`, a prompt part's file) and, with no file tab
 * selected or off the workbench, to the browser; a file tab whose view
 * doesn't edit (an image, audio) takes it and saves nothing.
 *
 * A key meant for what has focus is left alone: a terminal view that takes
 * keys (`is_fuz_terminal_key_target`) keeps every key but one — a backtick,
 * a `~`, Ctrl+K (kill-line), Ctrl+Space (NUL), Ctrl+B (back a character),
 * Ctrl+J (a newline) — since
 * any may be the program's. The one is Ctrl+backtick, which a terminal
 * yields (`always`, `is_terminal_yield_key`), so the focus can leave it. A
 * text field keeps the printable keys and the tab chords (Ctrl+Q,
 * Ctrl+Shift+Q), but not the other chords with Ctrl: they act from
 * anywhere but a terminal (a binding's `when`). The terminal's chord and
 * the tab chords (and Ctrl+S) wait out a modal dialog, whose inert page
 * would refuse the terminal's focus and which the tab chords would act behind. Off the
 * workbench (about, tabs, a page not found) the tab chords do nothing: the
 * editor area is hidden there, its tabs out of sight.
 *
 * @module
 */

import { is_editable, swallow } from '@fuzdev/fuz_util/dom.ts';

import { is_fuz_terminal_key_target } from './fuz_terminal/fuz_terminal_key_target.ts';
import { is_save_shortcut_target } from './save_shortcut.ts';
import type { FrontendIntentsApi } from './intent_spec.ts';
import type { LocalCallActionMethod } from './action_metatypes.ts';
import type { GroupFocusInput } from './action_specs.ts';

/**
 * A key and its modifiers. A letter or a `code` chord matches Shift exactly;
 * a symbol's Shift is part of the character it types (`~`), so it's not
 * checked. A symbol typed through AltGr is its Ctrl chord when the event
 * reports Ctrl without Alt, and otherwise its bare chord, since some systems
 * report AltGr itself as Ctrl+Alt.
 */
export interface KeyChord {
	/**
	 * The character the key types, lowercase for a letter. A letter also
	 * matches its physical key on a layout where that key types no ASCII
	 * character (Cyrillic, Greek), but not on one where it types another
	 * letter (a Dvorak K is K).
	 */
	readonly key?: string;
	/** The physical key (`KeyboardEvent.code`), for a key named by position, like Space. */
	readonly code?: string;
	readonly ctrl?: boolean;
	readonly alt?: boolean;
	readonly meta?: boolean;
	readonly shift?: boolean;
}

/**
 * The intents a chord calls with no input: a toggle, or an intent whose
 * input defaults to what's selected (`tab_close` closes the active group's
 * selected tab).
 */
export type KeymapBareMethod =
	| 'palette_toggle'
	| 'nav_toggle'
	| 'sidebar_toggle'
	| 'auxbar_toggle'
	| 'panel_toggle'
	| 'terminal_toggle'
	| 'tab_close'
	| 'tab_reopen_closed'
	| 'group_split'
	| 'file_save';

/** The intents a chord calls — `group_focus` with the group's place as its input. */
export type KeymapMethod = KeymapBareMethod | 'group_focus';

/**
 * Where a binding applies: `always` everywhere, a terminal view taking keys
 * included; `not_in_terminal` everywhere but such a view; `not_in_text`
 * nowhere a text field or a terminal has focus.
 */
export type KeymapWhen = 'always' | 'not_in_terminal' | 'not_in_text';

/** One chord of the keymap. */
export type KeymapBinding = {
	readonly chord: KeyChord;
	/** The chord as shown in the UI — Ctrl on every platform. */
	readonly label: string;
	readonly when: KeymapWhen;
} & (
	| { readonly method: KeymapBareMethod; readonly input?: undefined }
	| { readonly method: 'group_focus'; readonly input: GroupFocusInput }
);

/** The binding of Ctrl+`n` to focusing the `n`th editor group. */
const to_group_focus_binding = (n: number): KeymapBinding => ({
	chord: { code: `Digit${n}`, ctrl: true },
	label: `Ctrl+${n}`,
	method: 'group_focus',
	input: { index: n - 1 },
	when: 'not_in_terminal'
});

/**
 * The keymap, first match wins. Ctrl+Space is an input method switch on
 * some systems, so Ctrl+K comes first.
 */
export const KEYMAP: ReadonlyArray<KeymapBinding> = [
	{
		chord: { key: 'k', ctrl: true },
		label: 'Ctrl+K',
		method: 'palette_toggle',
		when: 'not_in_terminal'
	},
	{
		chord: { code: 'Space', ctrl: true },
		label: 'Ctrl+Space',
		method: 'palette_toggle',
		when: 'not_in_terminal'
	},
	{ chord: { key: '`' }, label: 'backtick `', method: 'nav_toggle', when: 'not_in_text' },
	{
		chord: { key: 'b', ctrl: true },
		label: 'Ctrl+B',
		method: 'sidebar_toggle',
		when: 'not_in_terminal'
	},
	{ chord: { key: '~' }, label: '~', method: 'auxbar_toggle', when: 'not_in_text' },
	{
		chord: { key: 'j', ctrl: true },
		label: 'Ctrl+J',
		method: 'panel_toggle',
		when: 'not_in_terminal'
	},
	{
		chord: { key: '`', ctrl: true },
		label: 'Ctrl+backtick `',
		method: 'terminal_toggle',
		when: 'always'
	},
	{ chord: { key: 'q', ctrl: true }, label: 'Ctrl+Q', method: 'tab_close', when: 'not_in_text' },
	{
		chord: { key: 'q', ctrl: true, shift: true },
		label: 'Ctrl+Shift+Q',
		method: 'tab_reopen_closed',
		when: 'not_in_text'
	},
	{
		chord: { key: '\\', ctrl: true },
		label: 'Ctrl+backslash \\',
		method: 'group_split',
		when: 'not_in_terminal'
	},
	{
		chord: { key: 's', ctrl: true },
		label: 'Ctrl+S',
		method: 'file_save',
		when: 'not_in_terminal'
	},
	{ chord: { key: 's', meta: true }, label: 'Cmd+S', method: 'file_save', when: 'not_in_terminal' },
	to_group_focus_binding(1),
	to_group_focus_binding(2),
	to_group_focus_binding(3)
];

/** The labels of the chords bound to `method`, in keymap order. */
export const to_keymap_labels = (method: LocalCallActionMethod): Array<string> =>
	KEYMAP.filter((binding) => binding.method === method).map((binding) => binding.label);

/** The chords of `method` as a title suffix, like ` [~]`, or `''` when none is bound. */
export const to_keymap_title_suffix = (method: LocalCallActionMethod): string => {
	const labels = to_keymap_labels(method);
	return labels.length ? ` [${labels.join(' or ')}]` : '';
};

/** The palette's chords, as shown in the UI. */
export const PALETTE_SHORTCUTS = to_keymap_labels('palette_toggle').join(' or ');

/** The parts of a keydown a chord reads. */
export type KeyChordEvent = Pick<
	KeyboardEvent,
	'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'key' | 'code'
> &
	Partial<Pick<KeyboardEvent, 'getModifierState'>>;

const LETTER_MATCHER = /^[a-z]$/;
const PRINTABLE_ASCII_MATCHER = /^[\x20-\x7e]$/;

/** Whether `event` is `chord`. */
export const matches_key_chord = (event: KeyChordEvent, chord: KeyChord): boolean => {
	if (event.metaKey !== !!chord.meta) return false;
	const { code, key } = chord;
	if (code !== undefined || (key !== undefined && LETTER_MATCHER.test(key))) {
		if (
			event.ctrlKey !== !!chord.ctrl ||
			event.altKey !== !!chord.alt ||
			event.shiftKey !== !!chord.shift
		) {
			return false;
		}
		if (code !== undefined) return event.code === code;
		return (
			event.key.toLowerCase() === key ||
			(event.code === `Key${key!.toUpperCase()}` && !PRINTABLE_ASCII_MATCHER.test(event.key))
		);
	}
	// a symbol: AltGr, which some systems report as Ctrl+Alt, types it rather than modifying it
	const altgr = event.getModifierState?.('AltGraph') ?? false;
	if (altgr) {
		// a Ctrl reported without Alt is one held with it
		if (chord.alt || (event.ctrlKey && !event.altKey) !== !!chord.ctrl) return false;
	} else if (event.ctrlKey !== !!chord.ctrl || event.altKey !== !!chord.alt) {
		return false;
	}
	return event.key === key;
};

/** The binding `event` is, if any. */
export const find_keymap_binding = (event: KeyChordEvent): KeymapBinding | undefined =>
	KEYMAP.find((binding) => matches_key_chord(event, binding.chord));

/**
 * Whether a keydown is one of the palette's chords — the open palette reads
 * them to close itself.
 */
export const is_palette_shortcut = (event: KeyChordEvent): boolean =>
	find_keymap_binding(event)?.method === 'palette_toggle';

/** Whether a modal `<dialog>` is open — fuz_ui's `Dialog` opens one with `showModal`. */
export const has_open_modal_dialog = (): boolean => {
	for (const dialog of document.querySelectorAll('dialog[open]')) {
		if (dialog.matches(':modal')) return true;
	}
	return false;
};

/**
 * Whether an input method holds the key (`isComposing`, `Process`, or key
 * code 229, which Safari sends on the Enter that confirms its text) — the
 * key is the IME's, so no chord acts on it.
 */
export const is_key_composing = (event: {
	readonly isComposing: boolean;
	readonly key: string;
	/** The legacy key code — lib.dom marks it deprecated, yet it's 229 while an IME holds the key. */
	readonly keyCode?: number;
}): boolean => event.isComposing || event.key === 'Process' || event.keyCode === 229;

/**
 * Whether a key is one a terminal view yields to the workbench — a binding
 * that applies `always` — passed to its views as their `pass_key`.
 */
export const is_terminal_yield_key = (event: KeyChordEvent): boolean =>
	find_keymap_binding(event)?.when === 'always';

/** Whether a binding leaves a key at `target` to it. */
export const is_keymap_excluded = (when: KeymapWhen, target: EventTarget | null): boolean =>
	when !== 'always' &&
	(is_fuz_terminal_key_target(target) || (when === 'not_in_text' && is_editable(target)));

/** The bindings past the palette's (its own branch) that do nothing while a modal dialog is open. */
const MODAL_WAITING_METHODS: ReadonlySet<KeymapMethod> = new Set([
	'terminal_toggle',
	'file_save',
	'tab_close',
	'tab_reopen_closed',
	'group_split',
	'group_focus'
]);

/** The bindings past the palette's that do nothing off the workbench, whose tabs are hidden there. */
const WORKBENCH_METHODS: ReadonlySet<KeymapMethod> = new Set([
	'tab_close',
	'tab_reopen_closed',
	'group_split',
	'group_focus'
]);

/** What the keymap reads (the app's `Ui` and shown workspace) and calls (its intents). */
export interface KeymapApp {
	readonly ui: { readonly show_palette: boolean };
	readonly workspace: { readonly groups: { readonly length: number } };
	/** The active group's selected tab's file — what Ctrl+S saves (`file_save`). */
	readonly editor: {
		readonly active_group: {
			readonly selected_tab?: { readonly path: string | null } | undefined;
		};
	};
	readonly intents: Pick<FrontendIntentsApi, KeymapMethod>;
}

/**
 * Run the binding `event` is, if any, swallowing it.
 *
 * @param workbench - whether the route shows the editor area (`is_workbench_route`)
 * @returns whether a binding ran
 */
export const handle_keymap_keydown = (
	event: KeyboardEvent,
	app: KeymapApp,
	workbench: boolean
): boolean => {
	if (is_key_composing(event)) return false;
	const binding = find_keymap_binding(event);
	if (!binding || is_keymap_excluded(binding.when, event.target)) return false;
	// Ctrl+digit is the browser's tab switch: claimed only where it focuses another group
	if (
		binding.method === 'group_focus' &&
		(!workbench ||
			app.workspace.groups.length < 2 ||
			binding.input.index === undefined ||
			binding.input.index >= app.workspace.groups.length)
	) {
		return false;
	}
	// Ctrl+S is a file tab's: with none selected, or in an editor saving itself (a prompt part's
	// file), the key goes on — to that editor, or the browser
	if (
		binding.method === 'file_save' &&
		(!workbench ||
			app.editor.active_group.selected_tab?.path == null ||
			is_save_shortcut_target(event.target))
	) {
		return false;
	}
	if (binding.method === 'palette_toggle') {
		// the browser's own Ctrl+K (its search bar) stays shut wherever the focus is
		if (app.ui.show_palette) {
			// the open palette closes itself on the chord through its own close, which returns the
			// focus — so the event goes on to its input, unstopped (with the focus out of the input,
			// which a click can't take but Tab can, nothing closes)
			event.preventDefault();
			return false;
		}
		// a modal dialog over the page keeps the palette from stacking on it
		swallow(event);
		if (!event.repeat && !has_open_modal_dialog()) app.intents.palette_toggle();
		return true;
	}
	swallow(event);
	// a held chord toggles once
	if (event.repeat) return true;
	// the terminal's, which spawns and moves the focus, waits out a modal dialog, whose inert page
	// would refuse the focus; the tab chords too, which would act behind it
	if (MODAL_WAITING_METHODS.has(binding.method) && has_open_modal_dialog()) return true;
	// the tab chords would act on tabs out of sight
	if (!workbench && WORKBENCH_METHODS.has(binding.method)) return true;
	if (binding.method === 'group_focus') app.intents.group_focus(binding.input);
	else void app.intents[binding.method]();
	return true;
};
