// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import PaneSplitter from '#lib/PaneSplitter.svelte';
import type { PaneName } from '#lib/action_specs.ts';
import { PANE_SIZES } from '#lib/workspace.svelte.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';

/** The splitter beside a side pane: keys and drags resize it through `pane_resize`. */

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount> | null;
let previews: Array<number | null>;
/** The size the pane renders at, as `Dashboard` measures it — `null` for the app's own. */
let rendered: number | null;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	target = document.createElement('div');
	document.body.append(target);
	previews = [];
	rendered = null;
	mounted = null;
});
afterEach(() => {
	if (mounted) void unmount(mounted);
	target.remove();
	app.dispose();
});

const render = (pane: PaneName): HTMLElement => {
	mounted = mount(FrontendContextHarness, {
		target,
		props: {
			app,
			component: PaneSplitter,
			props: {
				pane,
				get size() {
					return (
						rendered ??
						(pane === 'sidebar'
							? app.workspace.panes.sidebar.size
							: pane === 'auxbar'
								? app.workspace.panes.auxbar.size
								: app.workspace.panes.panel.size)
					);
				},
				label: `resize the ${pane}`,
				onpreview: (w: number | null) => previews.push(w)
			}
		}
	});
	flushSync();
	const el = target.querySelector<HTMLElement>('[role="separator"]');
	assert.ok(el);
	// jsdom has no pointer capture
	el.setPointerCapture = () => undefined;
	return el;
};

const key = (el: HTMLElement, init: KeyboardEventInit): KeyboardEvent => {
	const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
	el.dispatchEvent(event);
	flushSync();
	return event;
};

/** jsdom has no `PointerEvent`, so a `MouseEvent` carries its fields. */
const pointer = (
	el: HTMLElement,
	type: string,
	clientX: number,
	pointerId = 1,
	clientY = 0
): void => {
	const event = new MouseEvent(type, {
		bubbles: true,
		cancelable: true,
		clientX,
		clientY,
		button: 0
	});
	Object.defineProperty(event, 'pointerId', { value: pointerId });
	el.dispatchEvent(event);
	flushSync();
};

const resizes = (): Array<unknown> =>
	app.recent_intents.entries
		.filter((entry) => entry.method === 'pane_resize')
		.map((entry) => entry.input);

describe('PaneSplitter', () => {
	test('is a focusable vertical separator with its bounds', () => {
		const el = render('sidebar');
		assert.strictEqual(el.tabIndex, 0);
		assert.strictEqual(el.getAttribute('aria-orientation'), 'vertical');
		assert.strictEqual(el.getAttribute('aria-label'), 'resize the sidebar');
		assert.strictEqual(el.getAttribute('aria-valuenow'), String(PANE_SIZES.sidebar.initial));
		assert.strictEqual(el.getAttribute('aria-valuemin'), String(PANE_SIZES.sidebar.min));
		assert.strictEqual(el.getAttribute('aria-valuemax'), String(PANE_SIZES.sidebar.max));
	});

	test('the arrow keys step the nav the way they point, Shift further, Home and End to the bounds', () => {
		const el = render('sidebar');
		const start = app.workspace.panes.sidebar.size;
		assert.isTrue(key(el, { key: 'ArrowRight' }).defaultPrevented);
		assert.strictEqual(app.workspace.panes.sidebar.size, start + 16);
		key(el, { key: 'ArrowLeft', shiftKey: true });
		assert.strictEqual(app.workspace.panes.sidebar.size, start + 16 - 64);
		assert.strictEqual(el.getAttribute('aria-valuenow'), String(app.workspace.panes.sidebar.size));
		key(el, { key: 'Home' });
		assert.strictEqual(app.workspace.panes.sidebar.size, PANE_SIZES.sidebar.min);
		key(el, { key: 'End' });
		assert.strictEqual(app.workspace.panes.sidebar.size, PANE_SIZES.sidebar.max);
		assert.strictEqual(resizes().length, 4, 'one intent per key');
	});

	test("the auxbar, on the right, grows leftward, and other keys aren't the splitter's", () => {
		const el = render('auxbar');
		const start = app.workspace.panes.auxbar.size;
		key(el, { key: 'ArrowLeft' });
		assert.strictEqual(app.workspace.panes.auxbar.size, start + 16);
		for (const init of [{ key: 'a' }, { key: 'ArrowLeft', ctrlKey: true }]) {
			assert.isFalse(key(el, init).defaultPrevented, JSON.stringify(init));
		}
		assert.strictEqual(app.workspace.panes.auxbar.size, start + 16);
	});

	test('a drag previews its width, then ends in one intent', () => {
		const el = render('sidebar');
		const start = app.workspace.panes.sidebar.size;
		pointer(el, 'pointerdown', 100);
		pointer(el, 'pointermove', 130);
		pointer(el, 'pointermove', 150);
		assert.strictEqual(
			app.workspace.panes.sidebar.size,
			start,
			'the app waits for the drag to end'
		);
		assert.deepEqual(previews, [start + 30, start + 50]);
		pointer(el, 'pointerup', 150);
		assert.strictEqual(app.workspace.panes.sidebar.size, start + 50);
		assert.deepEqual(previews, [start + 30, start + 50, null]);
		assert.deepEqual(resizes(), [{ pane: 'sidebar', size: start + 50 }]);
	});

	test('a narrowing drag the rendered width follows still commits at its end', () => {
		const el = render('sidebar');
		const start = app.workspace.panes.sidebar.size;
		pointer(el, 'pointerdown', 100);
		pointer(el, 'pointermove', 60);
		// the pane renders at the preview, and the measurement comes back as the prop
		rendered = start - 40;
		flushSync();
		pointer(el, 'pointerup', 60);
		assert.deepEqual(resizes(), [{ pane: 'sidebar', size: start - 40 }]);
		assert.strictEqual(app.workspace.panes.sidebar.size, start - 40);
	});

	test('a drag is clamped, and the auxbar drags leftward', () => {
		const el = render('auxbar');
		pointer(el, 'pointerdown', 500);
		pointer(el, 'pointermove', -5000);
		pointer(el, 'pointerup', -5000);
		assert.strictEqual(app.workspace.panes.auxbar.size, PANE_SIZES.auxbar.max);
	});

	test("a cancelled drag, another pointer, or a drag that doesn't move resizes nothing", () => {
		const el = render('sidebar');
		const start = app.workspace.panes.sidebar.size;
		pointer(el, 'pointerdown', 100);
		pointer(el, 'pointermove', 140, 2);
		pointer(el, 'pointerup', 140, 2);
		assert.deepEqual(previews, [], "another pointer's moves are ignored");
		pointer(el, 'pointermove', 140);
		pointer(el, 'pointercancel', 140);
		assert.strictEqual(app.workspace.panes.sidebar.size, start);
		assert.deepEqual(previews, [start + 40, null]);
		pointer(el, 'pointerdown', 100);
		pointer(el, 'pointerup', 100);
		assert.deepEqual(resizes(), []);
	});

	test('a splitter unmounted mid-drag clears its preview, resizing nothing', () => {
		const el = render('sidebar');
		const start = app.workspace.panes.sidebar.size;
		pointer(el, 'pointerdown', 100);
		pointer(el, 'pointermove', 140);
		void unmount(mounted!);
		mounted = null;
		flushSync();
		assert.deepEqual(previews, [start + 40, null]);
		assert.strictEqual(app.workspace.panes.sidebar.size, start);
		assert.deepEqual(resizes(), []);
	});

	test('the panel, below the main area, grows upward on the vertical axis', () => {
		const el = render('panel');
		assert.strictEqual(el.getAttribute('aria-orientation'), 'horizontal');
		const start = app.workspace.panes.panel.size;
		key(el, { key: 'ArrowUp' });
		assert.strictEqual(app.workspace.panes.panel.size, start + 16);
		key(el, { key: 'ArrowDown', shiftKey: true });
		assert.strictEqual(app.workspace.panes.panel.size, start + 16 - 64);
		assert.isFalse(key(el, { key: 'ArrowLeft' }).defaultPrevented, 'the other axis is not its');
		pointer(el, 'pointerdown', 0, 1, 500);
		pointer(el, 'pointermove', 900, 1, 470);
		pointer(el, 'pointerup', 900, 1, 470);
		assert.strictEqual(
			app.workspace.panes.panel.size,
			start + 16 - 64 + 30,
			'only the vertical move counts'
		);
		pointer(el, 'pointerdown', 0, 1, 500);
		pointer(el, 'pointermove', 0, 1, 50_000);
		pointer(el, 'pointerup', 0, 1, 50_000);
		assert.strictEqual(app.workspace.panes.panel.size, PANE_SIZES.panel.min);
	});

	test('a double click restores the initial width', () => {
		const el = render('sidebar');
		app.intents.pane_resize({ pane: 'sidebar', size: 300 });
		el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		flushSync();
		assert.strictEqual(app.workspace.panes.sidebar.size, PANE_SIZES.sidebar.initial);
	});
});
