import { describe, test, assert } from 'vitest';

import { PaneSizing } from '#lib/pane_sizing.svelte.ts';

/** A pane's size in the workspace, as `Dashboard` reads it. */
const create_workspace_pane = (size: number): { size: number } => {
	const pane = $state({ size });
	return pane;
};

describe('PaneSizing', () => {
	test("lays the pane out at a drag's preview, else the workspace's size", () => {
		const pane = create_workspace_pane(300);
		const sizing = new PaneSizing(() => pane.size);
		assert.strictEqual(sizing.size, 300);
		pane.size = 320;
		assert.strictEqual(sizing.size, 320, 'follows the workspace');
		sizing.preview = 400;
		assert.strictEqual(sizing.size, 400, 'the preview wins');
		sizing.preview = null;
		assert.strictEqual(sizing.size, 320);
	});

	test('works the splitter from what renders, the workspace size before layout', () => {
		const pane = create_workspace_pane(300);
		const sizing = new PaneSizing(() => pane.size);
		assert.strictEqual(sizing.splitter_size, 300, 'before layout');
		sizing.rendered = 250;
		assert.strictEqual(sizing.splitter_size, 250, 'a narrow window holds it under');
		sizing.rendered = 500;
		assert.strictEqual(sizing.splitter_size, 300, 'never over the workspace size');
		sizing.preview = 600;
		assert.strictEqual(sizing.splitter_size, 300, 'nor the preview');
		pane.size = 200;
		assert.strictEqual(sizing.splitter_size, 200, 'follows the workspace');
	});
});
