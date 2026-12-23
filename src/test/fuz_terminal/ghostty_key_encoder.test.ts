import { test, describe, assert } from 'vitest';

import {
	GHOSTTY_KEY_MODS as M,
	GhosttyKeyEncoder,
	to_classic_ctrl_chord_bytes,
	type GhosttyKeyInput
} from '#lib/fuz_terminal/ghostty_key_encoder.ts';
import { GhosttyManifest } from '#lib/fuz_terminal/ghostty_manifest.ts';
import type { GhosttyTerminal } from '#lib/fuz_terminal/ghostty_terminal.ts';

import { create_ghostty_manifest_fixture } from './ghostty_manifest_fixture.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const ctrl_bracket: GhosttyKeyInput = {
	action: 'press',
	key: 'BRACKET_LEFT',
	mods: M.ctrl,
	text: '[',
	unshifted_codepoint: 91
};

describe('to_classic_ctrl_chord_bytes', () => {
	test('rewrites the library’s fixterms form for the chord', () => {
		assert.deepEqual(to_classic_ctrl_chord_bytes(ctrl_bracket, bytes('\x1b[91;5u')), bytes('\x1b'));
		assert.deepEqual(
			to_classic_ctrl_chord_bytes(
				{ ...ctrl_bracket, mods: M.ctrl | M.alt | M.caps_lock | M.ctrl_right },
				bytes('\x1b[91;7u')
			),
			bytes('\x1b\x1b')
		);
	});

	test('keeps any other form: modifyOtherKeys’, the Kitty protocol’s with event types, a C0 byte', () => {
		for (const out of ['\x1b[27;5;91~', '\x1b[91;5:1u', '\x1b', '\x1b[91u', '']) {
			assert.isNull(to_classic_ctrl_chord_bytes(ctrl_bracket, bytes(out)), JSON.stringify(out));
		}
	});

	test('keeps a release, Super, Alt used up making the text, and no Ctrl', () => {
		const out = bytes('\x1b[91;5u');
		assert.isNull(to_classic_ctrl_chord_bytes({ ...ctrl_bracket, action: 'release' }, out));
		assert.isNull(to_classic_ctrl_chord_bytes({ ...ctrl_bracket, mods: M.ctrl | M.super }, out));
		assert.isNull(to_classic_ctrl_chord_bytes({ ...ctrl_bracket, mods: M.alt }, out));
		// Alt a caller says made the text: Ctrl+[ without the prefix
		assert.deepEqual(
			to_classic_ctrl_chord_bytes(
				{ ...ctrl_bracket, mods: M.ctrl | M.alt, consumed_mods: M.alt },
				out
			),
			bytes('\x1b')
		);
	});

	test('the character: one-byte text, else the physical key, with no Shift or Super', () => {
		const out = bytes('\x1b[252;5u');
		assert.deepEqual(
			to_classic_ctrl_chord_bytes({ ...ctrl_bracket, text: 'ü', unshifted_codepoint: 252 }, out),
			bytes('\x1b')
		);
		// with Shift as well, the key's character isn't taken
		assert.isNull(
			to_classic_ctrl_chord_bytes(
				{ ...ctrl_bracket, mods: M.ctrl | M.shift, text: 'Ü', unshifted_codepoint: 252 },
				out
			)
		);
		// text that is one byte wins over the key
		assert.isNull(
			to_classic_ctrl_chord_bytes({ ...ctrl_bracket, text: 'x' }, bytes('\x1b[120;5u'))
		);
	});
});

/**
 * An encoder over a stand-in for a terminal and its module: enough to
 * construct it, and `on_call` throws from the first call `encode` makes.
 */
const create_unloaded_encoder = (on_call: () => never): GhosttyKeyEncoder => {
	const manifest = new GhosttyManifest(create_ghostty_manifest_fixture());
	const vt = {
		has_feature: () => true,
		resolve: <T>(resolver: (manifest: GhosttyManifest) => T): T => resolver(manifest),
		assert_not_poisoned: () => {},
		exports: { ghostty_key_encoder_set_from_terminal: on_call },
		memory: { with_opaque: () => 1, alloc: () => 1 }
	};
	return new GhosttyKeyEncoder({
		vt,
		handle: () => 1,
		add_dependent: () => {}
	} as unknown as GhosttyTerminal);
};

describe('GhosttyKeyEncoder.encode', () => {
	test('refuses mods outside GHOSTTY_KEY_MODS, before any call', () => {
		const encoder = create_unloaded_encoder(() => {
			throw new Error('called the module');
		});
		const all = Object.values(M).reduce((a, b) => a | b, 0);
		for (const field of ['mods', 'consumed_mods'] as const) {
			// the last two have only bits past the 32nd to refuse
			for (const value of [-1, 0.5, all + 1, 2 ** 32, 2 ** 32 + M.ctrl]) {
				assert.throws(
					() => encoder.encode({ action: 'press', key: 'A', [field]: value }),
					RangeError,
					`${field} must be GHOSTTY_KEY_MODS bits, got ${value}`
				);
			}
			// every defined bit passes the check, and reaches the module
			assert.throws(
				() => encoder.encode({ action: 'press', key: 'A', [field]: all }),
				'called the module'
			);
		}
	});
});
