<!--
@component

An edge between two areas, such as a pane and the main area, or two editor groups. Dragging it
resizes one of them, by its width or its height.

With the focus, the arrow keys along that axis move it, Shift for a bigger step, and Home and End
go to `min` and `max`. A double click restores `initial`.

A drag calls `onresize` only as it ends, so an intent behind it is recorded once and not on every
pointer move.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { swallow } from '@fuzdev/fuz_util/dom.ts';
	import { clamp } from '@fuzdev/fuz_util/maths.ts';

	const {
		size,
		min,
		max,
		initial,
		resizes_height = false,
		direction,
		label,
		onpreview,
		onresize
	}: {
		/**
		 * The area's size as rendered, in pixels, which a drag and the keys start from. It may
		 * follow a drag's preview.
		 */
		size: number;
		min: number;
		max: number;
		/** The size a double click restores. */
		initial: number;
		/** Whether the area is sized by its height, else its width. */
		resizes_height?: boolean;
		/** `1` when the area grows as the edge moves right or down, `-1` left or up. */
		direction: 1 | -1;
		/** Names the separator, like "resize the sidebar". */
		label: string;
		/** A drag's size as it moves, then `null` when it ends or is cancelled. */
		onpreview: (size: number | null) => void;
		/**
		 * The size a drag ended at, a key moved to, or a double click restored, rounded and then clamped
		 * to `min` and `max`. Not called for a drag that is cancelled or ends at the size it started at.
		 */
		onresize: (size: number) => void;
	} = $props();

	// whole pixels, as the panes store them
	const to_size = (value: number): number => clamp(Math.round(value), min, max);

	const KEY_STEP = 16;
	const KEY_STEP_LARGE = 64;

	// the drag under way: not reactive, the preview carries what renders
	let drag: { pointer_id: number; start: number; start_size: number; size: number } | null = null;

	const to_position = (e: PointerEvent): number => (resizes_height ? e.clientY : e.clientX);

	const resize = (value: number): void => {
		onresize(to_size(value));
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
		const next = to_size(drag.start_size + direction * (to_position(e) - drag.start));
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
	class="splitter"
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
	.splitter {
		width: var(--space_xs);
		height: 100%;
		cursor: col-resize;
		touch-action: none;
	}
	.splitter.resizes-height {
		width: 100%;
		height: var(--space_xs);
		cursor: row-resize;
	}
	.splitter:hover,
	.splitter:focus-visible {
		background-color: var(--border_color);
	}
</style>
