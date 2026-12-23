import { test, describe, assert } from 'vitest';

import {
	FuzTerminalState,
	type FuzTerminalStatus
} from '#lib/fuz_terminal/fuz_terminal_state.svelte.ts';

import { create_test_fuz_terminal_deps } from './fuz_terminal_test_helpers.ts';

describe('FuzTerminalState.cursor_box', () => {
	// never read: the view isn't attached
	const module = new Promise<WebAssembly.Module>(() => {});

	/** A focused view's cursor box at `status`, over a blinking block cursor. */
	const focused_cursor_box = (status: FuzTerminalStatus, accepts_input?: boolean) => {
		const state = new FuzTerminalState(
			() => ({ module, accepts_input }),
			create_test_fuz_terminal_deps(() => Promise.reject(new Error('never loaded')))
		);
		state.rows = [{ id: '0', runs: [] }];
		state.cursor = {
			style: 'block',
			visible: true,
			blinking: true,
			password_input: false,
			viewport: { x: 0, y: 0, wide_tail: false }
		};
		state.focused = true;
		state.status = status;
		return state.cursor_box;
	};

	test('solid and blinking while the focused view takes keys', () => {
		const box = focused_cursor_box({ kind: 'ready' });
		assert.ok(box);
		assert.strictEqual(box.shape, 'block');
		assert.strictEqual(box.blinking, true);
	});

	test('hollow and still while it takes none: input off, failed, or poisoned', () => {
		const stopped = { error: new Error('stopped'), message: 'stopped' };
		for (const [status, accepts_input] of [
			[{ kind: 'ready' }, false],
			[{ kind: 'failed', ...stopped }, true],
			[{ kind: 'poisoned', ...stopped }, true]
		] as const) {
			const box = focused_cursor_box(status, accepts_input);
			assert.ok(box, status.kind);
			assert.strictEqual(box.shape, 'block_hollow', status.kind);
			assert.strictEqual(box.blinking, false, status.kind);
		}
	});

	test('none while loading', () => {
		assert.isNull(focused_cursor_box({ kind: 'loading' }));
	});
});
