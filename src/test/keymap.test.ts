// @vitest-environment jsdom

import { test, describe, assert, afterEach } from 'vitest';

import {
	KEYMAP,
	find_keymap_binding,
	is_terminal_yield_key,
	PALETTE_SHORTCUTS,
	handle_keymap_keydown,
	matches_key_chord,
	to_keymap_title_suffix,
	type KeymapApp
} from '#lib/keymap.ts';
import { FUZ_TERMINAL_KEYS_ATTRIBUTE } from '#lib/fuz_terminal/fuz_terminal_key_target.ts';
import { SAVE_SHORTCUT_ATTRIBUTE } from '#lib/save_shortcut.ts';

/** A stand-in app: its `Ui` state, and intents that set it as the real handlers do. */
interface TestApp extends KeymapApp {
	/** The shown workspace's group count, which the group chords read. */
	workspace: { groups: { length: number } };
	show_nav: boolean;
	show_sidebar: boolean;
	show_auxbar: boolean;
	show_palette: boolean;
	show_panel: boolean;
	/** How many times the terminal was toggled. */
	terminal_toggles: number;
	/** How many times the selected tab was closed, and the last closed reopened. */
	closes: number;
	reopens: number;
	/** How many times the editor split, and the groups focused, by place. */
	splits: number;
	focused: Array<number | undefined>;
	/** The active group's selected tab, a file's when its `path` is set — what Ctrl+S saves. */
	editor: { active_group: { selected_tab: { path: string | null } | undefined } };
	saves: number;
}

const create_ui = (): TestApp => {
	const ui: TestApp = {
		show_nav: false,
		show_sidebar: false,
		show_auxbar: false,
		show_palette: false,
		show_panel: false,
		workspace: { groups: { length: 3 } },
		terminal_toggles: 0,
		closes: 0,
		reopens: 0,
		splits: 0,
		focused: [],
		editor: { active_group: { selected_tab: { path: '/w/a.ts' } } },
		saves: 0,
		get ui() {
			return ui;
		},
		intents: {
			auxbar_toggle: (input) => ({ show: (ui.show_auxbar = input?.show ?? !ui.show_auxbar) }),
			nav_toggle: (input) => ({ show: (ui.show_nav = input?.show ?? !ui.show_nav) }),
			sidebar_toggle: (input) => ({
				show: (ui.show_sidebar = input?.show ?? !ui.show_sidebar),
				view: input?.view ?? 'files'
			}),
			palette_toggle: (input) => ({ show: (ui.show_palette = input?.show ?? !ui.show_palette) }),
			panel_toggle: (input) => ({ show: (ui.show_panel = input?.show ?? !ui.show_panel) }),
			terminal_toggle: () => {
				ui.terminal_toggles++;
				return { show: true };
			},
			tab_close: () => {
				ui.closes++;
				return { result: 'closed' };
			},
			tab_reopen_closed: () => {
				ui.reopens++;
				return { tab: null };
			},
			group_split: () => {
				ui.splits++;
				return { group: null };
			},
			group_focus: (input) => {
				ui.focused.push(input?.index);
				return { found: true };
			},
			file_save: () => {
				ui.saves++;
				return Promise.resolve({ ok: true as const, value: { result: 'saved' as const } });
			}
		}
	};
	return ui;
};

const elements: Array<Element> = [];
afterEach(() => {
	for (const element of elements.splice(0)) element.remove();
});

const add = <T extends Element>(element: T): T => {
	document.body.append(element);
	elements.push(element);
	return element;
};

/**
 * Dispatch a keydown on `target`, running the handler as `Dashboard` does: on
 * `window`, in capture — on a workbench route unless `workbench` is false.
 */
const press = (
	target: Element,
	key: string,
	app: KeymapApp,
	init: KeyboardEventInit = {},
	workbench = true
): { event: KeyboardEvent; ran: boolean } => {
	let ran = false;
	const handler = (e: KeyboardEvent): void => {
		ran = handle_keymap_keydown(e, app, workbench);
	};
	window.addEventListener('keydown', handler, { capture: true });
	const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
	target.dispatchEvent(event);
	window.removeEventListener('keydown', handler, { capture: true });
	return { event, ran };
};

describe('handle_keymap_keydown', () => {
	test('backtick and tilde run from an ordinary target, swallowed', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		assert.ok(press(button, '`', ui).event.defaultPrevented);
		assert.isTrue(ui.show_nav);
		assert.ok(press(button, '~', ui, { shiftKey: true }).event.defaultPrevented);
		assert.isTrue(ui.show_auxbar);
		press(button, '~', ui);
		assert.isFalse(ui.show_auxbar);
	});

	test("a backtick or tilde an input method holds is the IME's", () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		for (const key of ['`', '~']) {
			const { event, ran } = press(button, key, ui, { isComposing: true });
			assert.isFalse(ran || event.defaultPrevented, key);
		}
		assert.isFalse(ui.show_nav || ui.show_auxbar);
	});

	test('Escape is no chord: the auxbar is a pane, not an overlay', () => {
		const ui = create_ui();
		ui.show_auxbar = true;
		const button = add(document.createElement('button'));
		const { event, ran } = press(button, 'Escape', ui);
		assert.isFalse(ran || event.defaultPrevented);
		assert.isTrue(ui.show_auxbar);
	});

	test('a backtick or tilde with Ctrl, Alt, or Meta is no chord of theirs', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		for (const key of ['`', '~']) {
			for (const init of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
				// Ctrl+backtick is the terminal's own chord
				if (key === '`' && init.ctrlKey) continue;
				const { event, ran } = press(button, key, ui, init);
				assert.isFalse(ran || event.defaultPrevented, `${key} ${JSON.stringify(init)}`);
			}
		}
		assert.isFalse(ui.show_nav || ui.show_auxbar);
		assert.strictEqual(ui.terminal_toggles, 0);
	});

	test('Ctrl+J toggles the panel, from a text field too, but a terminal keeps it', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		assert.ok(press(button, 'j', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.isTrue(ui.show_panel);
		const input = add(document.createElement('input'));
		assert.isTrue(press(input, 'j', ui, { ctrlKey: true }).ran);
		assert.isFalse(ui.show_panel);
		assert.isFalse(press(button, 'j', ui).ran, 'a bare j is no chord');
		assert.isFalse(press(button, 'J', ui, { ctrlKey: true, shiftKey: true }).ran);
		const terminal = add(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		const { event, ran } = press(terminal, 'j', ui, { ctrlKey: true });
		assert.isFalse(ran || event.defaultPrevented, 'a newline for the program');
		assert.isFalse(ui.show_panel);
	});

	test('Ctrl+B toggles the sidebar, from a text field too, but a terminal keeps it', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		assert.ok(press(button, 'b', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.isTrue(ui.show_sidebar);
		const input = add(document.createElement('input'));
		assert.isTrue(press(input, 'b', ui, { ctrlKey: true }).ran);
		assert.isFalse(ui.show_sidebar);
		assert.isFalse(press(button, 'b', ui).ran, 'a bare b is no chord');
		const terminal = add(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		const { event, ran } = press(terminal, 'b', ui, { ctrlKey: true });
		assert.isFalse(ran || event.defaultPrevented, 'back a character, for the program');
		assert.isFalse(ui.show_sidebar);
	});

	test('Ctrl+Q closes the tab and Ctrl+Shift+Q reopens one, but not in a text field or a terminal', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		assert.ok(press(button, 'q', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.strictEqual(ui.closes, 1);
		assert.ok(press(button, 'Q', ui, { ctrlKey: true, shiftKey: true }).event.defaultPrevented);
		assert.strictEqual(ui.reopens, 1);
		assert.strictEqual(ui.closes, 1, 'Shift makes it the reopen');
		const input = add(document.createElement('input'));
		const terminal = add(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		for (const [target, owner] of [
			[input, "the text field's"],
			[terminal, "the program's"]
		] as const) {
			assert.isFalse(press(target, 'q', ui, { ctrlKey: true }).ran, owner);
			const reopen = press(target, 'Q', ui, { ctrlKey: true, shiftKey: true }).ran;
			assert.isFalse(reopen, `${owner}, shifted`);
		}
		assert.isFalse(press(button, 'q', ui).ran, 'a bare q is no chord');
		assert.isFalse(press(button, 'q', ui, { ctrlKey: true, altKey: true }).ran, 'nor Ctrl+Alt+Q');
		assert.deepEqual([ui.closes, ui.reopens], [1, 1]);
	});

	test('Ctrl+backslash splits and Ctrl+1–3 focus a group, from a text field too, but a terminal keeps them', () => {
		const ui = create_ui();
		const input = add(document.createElement('input'));
		assert.ok(press(input, '\\', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.strictEqual(ui.splits, 1);
		for (const [n, code] of [
			[1, 'Digit1'],
			[2, 'Digit2'],
			[3, 'Digit3']
		] as const) {
			assert.ok(press(input, String(n), ui, { ctrlKey: true, code }).event.defaultPrevented);
		}
		assert.deepEqual(ui.focused, [0, 1, 2], 'each chord its place in the row');
		const button = add(document.createElement('button'));
		assert.isFalse(press(button, '4', ui, { ctrlKey: true, code: 'Digit4' }).ran, 'no fourth');
		assert.isFalse(press(button, '1', ui, { code: 'Digit1' }).ran, 'a bare 1 is no chord');
		const shifted = press(button, '!', ui, { ctrlKey: true, shiftKey: true, code: 'Digit1' });
		assert.isFalse(shifted.ran, "Ctrl+Shift+1 is the markdown view's");
		const terminal = add(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		assert.isFalse(
			press(terminal, '\\', ui, { ctrlKey: true }).ran,
			"Ctrl+backslash is the program's"
		);
		assert.isFalse(press(terminal, '1', ui, { ctrlKey: true, code: 'Digit1' }).ran);
		assert.deepEqual([ui.splits, ui.focused.length], [1, 3]);
		// left to the browser's tab switch where it focuses no other group
		ui.workspace.groups.length = 2;
		const third = press(button, '3', ui, { ctrlKey: true, code: 'Digit3' });
		assert.isFalse(third.ran || third.event.defaultPrevented, 'no third group');
		ui.workspace.groups.length = 1;
		const only = press(button, '1', ui, { ctrlKey: true, code: 'Digit1' });
		assert.isFalse(only.ran || only.event.defaultPrevented, 'one group');
		assert.strictEqual(ui.focused.length, 3);
	});

	test('Ctrl+backtick toggles the terminal from anywhere, a terminal taking keys included', () => {
		const ui = create_ui();
		const terminal = add(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		const input = add(document.createElement('input'));
		for (const target of [terminal, input, add(document.createElement('button'))]) {
			assert.ok(press(target, '`', ui, { ctrlKey: true }).event.defaultPrevented);
		}
		assert.strictEqual(ui.terminal_toggles, 3);
		assert.isTrue(is_terminal_yield_key(new KeyboardEvent('keydown', { key: '`', ctrlKey: true })));
		for (const init of [{}, { ctrlKey: true, shiftKey: false, key: 'k' }, { altKey: true }]) {
			const event = new KeyboardEvent('keydown', { key: '`', ...init });
			assert.isFalse(is_terminal_yield_key(event), JSON.stringify(init));
		}
	});

	test('a backtick typed through AltGr is the bare one: the nav, or in a terminal the program', () => {
		const altgr = (event: KeyboardEvent): KeyboardEvent => {
			Object.defineProperty(event, 'getModifierState', {
				value: (key: string) => key === 'AltGraph'
			});
			return event;
		};
		const event = altgr(new KeyboardEvent('keydown', { key: '`', ctrlKey: true, altKey: true }));
		assert.strictEqual(find_keymap_binding(event)?.method, 'nav_toggle');
		assert.isFalse(is_terminal_yield_key(event));
		// with Ctrl held it's the Ctrl chord, which a terminal yields
		const held = altgr(new KeyboardEvent('keydown', { key: '`', ctrlKey: true }));
		assert.strictEqual(find_keymap_binding(held)?.method, 'terminal_toggle');
		assert.isTrue(is_terminal_yield_key(held));
		const tilde = altgr(new KeyboardEvent('keydown', { key: '~', ctrlKey: true }));
		assert.isUndefined(find_keymap_binding(tilde), 'Ctrl+~ is no chord');
	});

	test('a backslash typed through AltGr is typed, and Ctrl held with AltGr splits', () => {
		const event = (init: KeyboardEventInit): KeyboardEvent => {
			const e = new KeyboardEvent('keydown', { key: '\\', ...init });
			Object.defineProperty(e, 'getModifierState', {
				value: (state: string) => state === 'AltGraph'
			});
			return e;
		};
		assert.isUndefined(find_keymap_binding(event({})), 'AltGr alone');
		assert.isUndefined(
			find_keymap_binding(event({ ctrlKey: true, altKey: true })),
			'AltGr reported as Ctrl+Alt'
		);
		// where AltGr isn't reported as Ctrl+Alt, a Ctrl on its own is one held
		assert.strictEqual(find_keymap_binding(event({ ctrlKey: true }))?.method, 'group_split');
	});

	test('a text field keeps its keys', () => {
		const ui = create_ui();
		const input = add(document.createElement('input'));
		for (const key of ['`', '~']) {
			const { event, ran } = press(input, key, ui);
			assert.isFalse(ran || event.defaultPrevented, key);
		}
		assert.isFalse(ui.show_nav || ui.show_auxbar);
	});

	test('a terminal taking keys keeps them, an element inside it included', () => {
		const ui = create_ui();
		ui.show_auxbar = true;
		const root = add(document.createElement('div'));
		root.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		const row = root.appendChild(document.createElement('span'));
		for (const target of [root, row]) {
			for (const key of ['`', '~', 'Escape']) {
				const { event, ran } = press(target, key, ui);
				assert.isFalse(ran || event.defaultPrevented, key);
			}
		}
		assert.isFalse(ui.show_nav);
		assert.isTrue(ui.show_auxbar);
		// one that stops taking keys drops the attribute, and the shortcuts apply again
		root.removeAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE);
		assert.isTrue(press(row, '`', ui).ran);
	});

	test('Ctrl+K and Ctrl+Space open the palette, swallowed', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		assert.ok(press(button, 'k', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.isTrue(ui.show_palette);
		ui.show_palette = false;
		press(button, ' ', ui, { ctrlKey: true, code: 'Space' });
		assert.isTrue(ui.show_palette);
		// a held chord's repeats are swallowed but toggle nothing
		ui.show_palette = false;
		const held = press(button, 'k', ui, { ctrlKey: true, repeat: true });
		assert.isTrue(held.event.defaultPrevented);
		assert.isFalse(ui.show_palette);
	});

	test('the palette leaves other chords alone', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		for (const init of [
			{ ctrlKey: true, shiftKey: true },
			{ ctrlKey: true, altKey: true },
			{ ctrlKey: true, metaKey: true },
			{ metaKey: true },
			{}
		]) {
			const { event, ran } = press(button, 'k', ui, init);
			assert.isFalse(ran || event.defaultPrevented, JSON.stringify(init));
		}
		assert.isFalse(ui.show_palette);
	});

	test('Ctrl+K and Ctrl+Space open the palette from a text field, but a terminal keeps them', () => {
		const ui = create_ui();
		const input = add(document.createElement('textarea'));
		for (const [key, code] of [
			['k', 'KeyK'],
			[' ', 'Space']
		] as const) {
			ui.show_palette = false;
			assert.ok(press(input, key, ui, { ctrlKey: true, code }).event.defaultPrevented, key);
			assert.isTrue(ui.show_palette, key);
		}
		ui.show_palette = false;
		const terminal = add(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		for (const [key, code] of [
			['k', 'KeyK'],
			[' ', 'Space']
		] as const) {
			const { event, ran } = press(terminal, key, ui, { ctrlKey: true, code });
			assert.isFalse(ran || event.defaultPrevented, key);
		}
		assert.isFalse(ui.show_palette);
	});

	test('the open palette gets its own chord, to close itself, the browser kept out', () => {
		const ui = create_ui();
		ui.show_palette = true;
		const input = add(document.createElement('input'));
		let reached = false;
		input.addEventListener('keydown', () => (reached = true));
		const { event, ran } = press(input, 'k', ui, { ctrlKey: true });
		assert.isFalse(ran);
		assert.isTrue(reached, 'the palette input still gets it');
		assert.isTrue(event.defaultPrevented, "the browser's Ctrl+K stays shut");
		assert.isTrue(ui.show_palette);
		// focus dropped out of the palette (a click on its padding) — still never the browser's
		const outside = press(document.body, 'k', ui, { ctrlKey: true });
		assert.isTrue(outside.event.defaultPrevented);
		assert.isTrue(ui.show_palette);
	});

	test("an input method's Ctrl+Space in a text field stays the IME's", () => {
		const ui = create_ui();
		const input = add(document.createElement('input'));
		for (const init of [
			{ isComposing: true },
			{ key: 'Process' },
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			{ keyCode: 229 }
		] as Array<KeyboardEventInit>) {
			const { event, ran } = press(input, init.key ?? ' ', ui, {
				ctrlKey: true,
				code: 'Space',
				...init
			});
			assert.isFalse(ran || event.defaultPrevented, JSON.stringify(init));
		}
		assert.isFalse(ui.show_palette);
	});

	test('Ctrl+K on a layout whose K key types no ASCII letter, but not a Dvorak K', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		press(button, 'л', ui, { ctrlKey: true, code: 'KeyK' });
		assert.isTrue(ui.show_palette);
		// Dvorak's physical K types `t`
		const { ran } = press(button, 't', ui, { ctrlKey: true, code: 'KeyK' });
		assert.isFalse(ran);
		assert.isTrue(ui.show_palette);
	});

	test('Ctrl+S and Cmd+S save the selected file tab, from a text field too, but a terminal keeps them', () => {
		const ui = create_ui();
		const input = add(document.createElement('input'));
		assert.ok(press(input, 's', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.ok(press(input, 'S', ui, { ctrlKey: true }).ran, 'Caps Lock');
		assert.ok(press(input, 's', ui, { metaKey: true }).ran);
		assert.strictEqual(ui.saves, 3);
		const terminal = add(document.createElement('div'));
		terminal.setAttribute(FUZ_TERMINAL_KEYS_ATTRIBUTE, '');
		assert.isFalse(press(terminal, 's', ui, { ctrlKey: true }).ran);
		assert.strictEqual(ui.saves, 3);
	});

	test('Ctrl+S goes on, unswallowed, to an editor saving itself, with no file tab, or off the workbench', () => {
		const ui = create_ui();
		const editor = add(document.createElement('textarea'));
		editor.setAttribute(SAVE_SHORTCUT_ATTRIBUTE, '');
		const button = add(document.createElement('button'));
		const cases: Array<[Element, boolean]> = [
			[editor, true],
			[button, false]
		];
		for (const [target, workbench] of cases) {
			const { event, ran } = press(target, 's', ui, { ctrlKey: true }, workbench);
			assert.isFalse(ran || event.defaultPrevented);
		}
		ui.editor.active_group.selected_tab = { path: null };
		const { event, ran } = press(button, 's', ui, { ctrlKey: true });
		assert.isFalse(ran || event.defaultPrevented, 'a view tab selected');
		assert.strictEqual(ui.saves, 0);
	});

	test('a modal dialog keeps the palette, terminal, and tab chords from acting behind it, swallowed', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		const dialog = add(document.createElement('dialog'));
		// jsdom has no `showModal`, so the dialog claims `:modal` itself
		dialog.setAttribute('open', '');
		const matches = dialog.matches.bind(dialog);
		// `defineProperty`, not assignment: lib.dom types `matches` with type-predicate overloads
		Object.defineProperty(dialog, 'matches', {
			value: (selector: string) => selector === ':modal' || matches(selector)
		});
		assert.ok(press(button, 'k', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.isFalse(ui.show_palette);
		assert.ok(press(button, '`', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.strictEqual(ui.terminal_toggles, 0, 'nor does the terminal toggle under it');
		assert.ok(press(button, 'q', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.ok(press(button, 'Q', ui, { ctrlKey: true, shiftKey: true }).event.defaultPrevented);
		assert.deepEqual([ui.closes, ui.reopens], [0, 0], 'nor do the tab chords act behind it');
		assert.ok(press(button, 's', ui, { ctrlKey: true }).event.defaultPrevented);
		assert.strictEqual(ui.saves, 0, 'nor a save behind it');
		assert.isTrue(press(button, 'j', ui, { ctrlKey: true }).ran, 'a pane still toggles');
		assert.isTrue(ui.show_panel);
	});

	test('off the workbench the tab chords do nothing, swallowed, and the others still act', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		const off = (key: string, init: KeyboardEventInit) => press(button, key, ui, init, false);
		assert.ok(off('q', { ctrlKey: true }).event.defaultPrevented);
		assert.ok(off('Q', { ctrlKey: true, shiftKey: true }).event.defaultPrevented);
		assert.ok(off('\\', { ctrlKey: true }).event.defaultPrevented);
		assert.isFalse(
			off('1', { ctrlKey: true, code: 'Digit1' }).event.defaultPrevented,
			"Ctrl+1 stays the browser's"
		);
		assert.deepEqual([ui.closes, ui.reopens], [0, 0], 'no hidden tab closes or reopens');
		assert.deepEqual([ui.splits, ui.focused.length], [0, 0], 'no hidden group splits or focuses');
		assert.isTrue(off('j', { ctrlKey: true }).ran, 'a pane still toggles');
		assert.isTrue(ui.show_panel);
		assert.isTrue(off('`', { ctrlKey: true }).ran, 'the terminal still toggles');
		assert.strictEqual(ui.terminal_toggles, 1);
		assert.isTrue(off('k', { ctrlKey: true }).ran, 'the palette still opens');
		assert.isTrue(ui.show_palette);
	});

	test('a held chord toggles once, its repeats swallowed', () => {
		const ui = create_ui();
		const button = add(document.createElement('button'));
		press(button, 'j', ui, { ctrlKey: true });
		for (const key of ['j', '`']) {
			const { event, ran } = press(button, key, ui, { ctrlKey: true, repeat: true });
			assert.isTrue(ran && event.defaultPrevented, key);
		}
		press(button, '`', ui, { repeat: true });
		assert.isTrue(ui.show_panel);
		assert.strictEqual(ui.terminal_toggles, 0);
		assert.isFalse(ui.show_nav);
	});
});

describe('matches_key_chord', () => {
	const event = (init: KeyboardEventInit & { altgr?: boolean }) => {
		const { altgr = false, ...rest } = init;
		const e = new KeyboardEvent('keydown', rest);
		Object.defineProperty(e, 'getModifierState', {
			value: (state: string) => state === 'AltGraph' && altgr
		});
		return e;
	};

	test('a symbol typed through AltGr, reported as Ctrl+Alt, is its chord', () => {
		assert.isTrue(
			matches_key_chord(event({ key: '~', ctrlKey: true, altKey: true, altgr: true }), { key: '~' })
		);
		assert.isFalse(
			matches_key_chord(event({ key: '~', ctrlKey: true, altKey: true }), { key: '~' })
		);
	});

	test('a letter matches Shift exactly, and Caps Lock types it uppercase', () => {
		assert.isTrue(matches_key_chord(event({ key: 'K', ctrlKey: true }), { key: 'k', ctrl: true }));
		assert.isFalse(
			matches_key_chord(event({ key: 'K', ctrlKey: true, shiftKey: true }), {
				key: 'k',
				ctrl: true
			})
		);
	});

	test('a code chord matches the physical key and its modifiers', () => {
		assert.isTrue(
			matches_key_chord(event({ key: ' ', code: 'Space', ctrlKey: true }), {
				code: 'Space',
				ctrl: true
			})
		);
		assert.isFalse(
			matches_key_chord(event({ key: ' ', code: 'Space' }), { code: 'Space', ctrl: true })
		);
	});
});

describe('the keymap as data', () => {
	test('each binding names a label, and the shown chords come from it', () => {
		for (const binding of KEYMAP) assert.ok(binding.label, binding.method);
		assert.strictEqual(PALETTE_SHORTCUTS, 'Ctrl+K or Ctrl+Space');
		assert.strictEqual(to_keymap_title_suffix('nav_toggle'), ' [backtick `]');
		assert.strictEqual(to_keymap_title_suffix('explorer_mode_set'), '');
		assert.strictEqual(to_keymap_title_suffix('panel_toggle'), ' [Ctrl+J]');
	});
});
