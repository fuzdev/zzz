<script lang="ts">
	import { onDestroy } from 'svelte';
	import { swallow } from '@fuzdev/fuz_util/dom.ts';

	import type { PaneName } from './action_specs.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import { PANE_WIDTHS, clamp_pane_width } from './ui.svelte.ts';

	/*

	The edge between a side pane and the main area: drag it, or focus it and press the arrow
	keys, to resize the pane. A drag previews its width through `onpreview` and ends in one
	`pane_resize` call, so the recent intents record the resize once, not every pointer move.
	A double click restores the pane's initial width.

	*/

	const {
		pane,
		width,
		label,
		onpreview
	}: {
		pane: PaneName;
		/**
		 * The pane's width as rendered, which a narrow window can hold under the
		 * app's — the value a drag and the keys start from. It may follow a
		 * drag's preview, so a drag's end compares with where it started.
		 */
		width: number;
		/** Names the separator, like "resize the nav". */
		label: string;
		/** A drag's width as it moves, then `null` when it ends or is cancelled. */
		onpreview: (width: number | null) => void;
	} = $props();

	const app = frontend_context.get();

	const { min, max, initial } = $derived(PANE_WIDTHS[pane]);

	/** The nav grows rightward, the auxbar leftward. */
	const direction = $derived(pane === 'nav' ? 1 : -1);

	const KEY_STEP = 16;
	const KEY_STEP_LARGE = 64;

	/** The drag under way: not reactive, the preview carries what renders. */
	let drag: { pointer_id: number; start_x: number; start_width: number; width: number } | null =
		null;

	const resize = (size: number): void => {
		app.intents.pane_resize({ pane, size });
	};

	const end_drag = (commit: boolean): void => {
		if (!drag) return;
		const { width: dragged, start_width } = drag;
		drag = null;
		onpreview(null);
		if (commit && dragged !== start_width) resize(dragged);
	};

	// a splitter removed mid-drag (its pane hidden by a chord) gets no `pointerup` or
	// `lostpointercapture` of its own, so the preview it started is cleared here
	onDestroy(() => end_drag(false));

	const onpointerdown = (e: PointerEvent): void => {
		if (e.button !== 0 || drag) return;
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { pointer_id: e.pointerId, start_x: e.clientX, start_width: width, width };
	};

	const onpointermove = (e: PointerEvent): void => {
		if (drag?.pointer_id !== e.pointerId) return;
		const next = clamp_pane_width(pane, drag.start_width + direction * (e.clientX - drag.start_x));
		if (next === drag.width) return;
		drag.width = next;
		onpreview(next);
	};

	const onpointerup = (e: PointerEvent): void => {
		if (drag?.pointer_id === e.pointerId) end_drag(true);
	};

	const onkeydown = (e: KeyboardEvent): void => {
		if (e.ctrlKey || e.altKey || e.metaKey) return;
		let size: number;
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
			size = width + (e.key === 'ArrowRight' ? 1 : -1) * direction * step;
		} else if (e.key === 'Home') {
			size = min;
		} else if (e.key === 'End') {
			size = max;
		} else {
			return;
		}
		swallow(e);
		end_drag(false);
		resize(size);
	};
</script>

<!-- a focusable separator is the window splitter pattern: it takes the arrow keys -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="pane-splitter"
	role="separator"
	aria-orientation="vertical"
	aria-label={label}
	aria-valuenow={width}
	aria-valuemin={min}
	aria-valuemax={max}
	tabindex="0"
	title="{label} — drag, or the arrow keys; double click to reset"
	{onpointerdown}
	{onpointermove}
	{onpointerup}
	onpointercancel={() => end_drag(false)}
	onlostpointercapture={() => end_drag(false)}
	ondblclick={() => resize(initial)}
	{onkeydown}
></div>

<style>
	.pane-splitter {
		width: var(--space_xs);
		height: 100%;
		cursor: col-resize;
		touch-action: none;
	}
	.pane-splitter:hover,
	.pane-splitter:focus-visible {
		background-color: var(--border_color);
	}
</style>
