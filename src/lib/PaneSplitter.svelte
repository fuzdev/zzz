<!--
@component

The edge between a pane and the main area (`Splitter`). It sizes a side pane's width, or the
panel's height, through `pane_resize`.
-->
<script lang="ts">
	import type { PaneName } from './action_specs.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import Splitter from './Splitter.svelte';
	import { PANE_SIZES } from './workspace.svelte.ts';

	const {
		pane,
		size,
		label,
		onpreview
	}: {
		pane: PaneName;
		/**
		 * The pane's size as rendered, in pixels, which a drag and the keys start from.
		 * In a small window it can be less than the workspace's size.
		 */
		size: number;
		/** Names the separator, like "resize the sidebar". */
		label: string;
		/** A drag's size as it moves, then `null` when it ends or is cancelled. */
		onpreview: (size: number | null) => void;
	} = $props();

	const app = frontend_context.get();

	const { min, max, initial } = $derived(PANE_SIZES[pane]);
</script>

<!-- the sidebar grows rightward, the auxbar leftward, the panel upward -->
<Splitter
	{size}
	{min}
	{max}
	{initial}
	resizes_height={pane === 'panel'}
	direction={pane === 'sidebar' ? 1 : -1}
	{label}
	{onpreview}
	onresize={(value) => app.intents.pane_resize({ pane, size: value })}
/>
