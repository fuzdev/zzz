<script lang="ts">
	import { onDestroy } from 'svelte';
	import { swallow } from '@fuzdev/fuz_util/dom.ts';

	import type { PaneName } from './action_specs.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import { PANE_SIZES, clamp_pane_size } from './workspace.svelte.ts';

	/*

	The edge between a pane and the main area: drag it, or focus it and press the arrow keys,
	to resize the pane — a side pane's width, left and right; the panel's height, up and down. A
	drag previews its size through `onpreview` and ends in one `pane_resize` call, so the
	recent intents record the resize once, not every pointer move. A double click restores the
	pane's initial size.

	*/

	const {
		pane,
		size,
		label,
		onpreview
	}: {
		pane: PaneName;
		/**
		 * The pane's size as rendered, which a small window can hold under the
		 * app's — the value a drag and the keys start from. It may follow a
		 * drag's preview, so a drag's end compares with where it started.
		 */
		size: number;
		/** Names the separator, like "resize the sidebar". */
		label: string;
		/** A drag's size as it moves, then `null` when it ends or is cancelled. */
		onpreview: (size: number | null) => void;
	} = $props();

	const app = frontend_context.get();

	const { min, max, initial } = $derived(PANE_SIZES[pane]);

	/** The panel is sized by its height, the side panes by their widths. */
	const resizes_height = $derived(pane === 'panel');

	/** The sidebar grows rightward, the auxbar leftward, the panel upward. */
	const direction = $derived(pane === 'sidebar' ? 1 : -1);

	const KEY_STEP = 16;
	const KEY_STEP_LARGE = 64;

	/** The drag under way: not reactive, the preview carries what renders. */
	let drag: { pointer_id: number; start: number; start_size: number; size: number } | null = null;

	const to_position = (e: PointerEvent): number => (resizes_height ? e.clientY : e.clientX);

	const resize = (size: number): void => {
		app.intents.pane_resize({ pane, size });
	};

	const end_drag = (commit: boolean): void => {
		if (!drag) return;
		const { size: dragged, start_size } = drag;
		drag = null;
		onpreview(null);
		if (commit && dragged !== start_size) resize(dragged);
	};

	// a splitter removed mid-drag (its pane hidden by a chord) gets no `pointerup` or
	// `lostpointercapture` of its own, so the preview it started is cleared here
	onDestroy(() => end_drag(false));

	const onpointerdown = (e: PointerEvent): void => {
		if (e.button !== 0 || drag) return;
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { pointer_id: e.pointerId, start: to_position(e), start_size: size, size };
	};

	const onpointermove = (e: PointerEvent): void => {
		if (drag?.pointer_id !== e.pointerId) return;
		const next = clamp_pane_size(pane, drag.start_size + direction * (to_position(e) - drag.start));
		if (next === drag.size) return;
		drag.size = next;
		onpreview(next);
	};

	const onpointerup = (e: PointerEvent): void => {
		if (drag?.pointer_id === e.pointerId) end_drag(true);
	};

	const onkeydown = (e: KeyboardEvent): void => {
		if (e.ctrlKey || e.altKey || e.metaKey) return;
		// the arrows along the pane's axis move the edge their way
		const [backward, forward] = resizes_height
			? ['ArrowUp', 'ArrowDown']
			: ['ArrowLeft', 'ArrowRight'];
		let next: number;
		if (e.key === backward || e.key === forward) {
			const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
			next = size + (e.key === forward ? 1 : -1) * direction * step;
		} else if (e.key === 'Home') {
			next = min;
		} else if (e.key === 'End') {
			next = max;
		} else {
			return;
		}
		swallow(e);
		end_drag(false);
		resize(next);
	};
</script>

<!-- a focusable separator is the window splitter pattern: it takes the arrow keys -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="pane-splitter"
	role="separator"
	aria-orientation={resizes_height ? 'horizontal' : 'vertical'}
	aria-label={label}
	aria-valuenow={size}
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
	class:resizes-height={resizes_height}
></div>

<style>
	.pane-splitter {
		width: var(--space_xs);
		height: 100%;
		cursor: col-resize;
		touch-action: none;
	}
	.pane-splitter.resizes-height {
		width: 100%;
		height: var(--space_xs);
		cursor: row-resize;
	}
	.pane-splitter:hover,
	.pane-splitter:focus-visible {
		background-color: var(--border_color);
	}
</style>
