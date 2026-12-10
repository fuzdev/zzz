<script lang="ts">
	import type { PartUnion } from './part.svelte.ts';
	import PartToggleButton from './PartToggleButton.svelte';
	import PartRemoveButton from './PartRemoveButton.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import PartContextmenu from './PartContextmenu.svelte';
	import DiskfilePartDraftLabel from './DiskfilePartDraftLabel.svelte';
	import { get_part_type_icon, type PartOwner } from './part_helpers.ts';

	const {
		part,
		owner
	}: {
		part: PartUnion;
		/** What the part belongs to — without one, the part can't be removed from here. */
		owner?: PartOwner | undefined;
	} = $props();

	const total_chars = $derived(part.enabled ? part.length : 0);
	// TODO bug here where the xml tag is not taken into account, so they add up to less than 100% as calculated
	const percent = $derived(total_chars && owner?.length ? (total_chars / owner.length) * 100 : 0);

	// TODO visuals are very basic
</script>

<PartContextmenu {part} {owner}>
	<div
		class="part-summary flex justify-content:space-between gap_xs2 font_size_sm relative panel"
		class:dormant={!part.enabled}
	>
		<div class="progress-bar" style:width="{percent}%"></div>
		<!-- the name truncates, the draft label always shows, and the preview takes what's left -->
		<div class="row gap_xs flex:1 min-width:0 white-space:nowrap pl_sm py_xs3">
			<Icon data={get_part_type_icon(part)} />
			<span class="ellipsis">{part.name}</span>
			{#if part.type === 'diskfile'}<DiskfilePartDraftLabel {part} />{/if}
			<span class="ellipsis flex:1">{part.content_preview}</span>
		</div>
		<div class="controls flex gap_xs2">
			<PartToggleButton {part} />
			{#if owner}
				<PartRemoveButton {part} {owner} />
			{/if}
		</div>
	</div>
</PartContextmenu>

<style>
	.progress-bar {
		position: absolute;
		left: 0;
		top: 0;
		height: 100%;
		background: var(--shade_50);
		opacity: 10%;
		transition: width var(--duration_3) ease-in-out;
		border-radius: var(--border_radius_xs);
	}

	.controls {
		visibility: hidden;
	}
	.part-summary:hover .controls {
		visibility: visible;
	}
</style>
