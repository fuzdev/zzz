<!--
@component

Says that a file part sends an unsaved draft and not the file on disk, and whether the file has since
changed or been deleted there. Renders nothing for a part with no draft (`DiskfilePart.draft_status`).
-->
<script lang="ts">
	import type { DiskfilePart } from './part.svelte.ts';

	const { part }: { part: DiskfilePart } = $props();

	const label = $derived(
		part.draft_status === 'conflict'
			? 'unsaved draft, changed on disk'
			: part.draft_status === 'deleted'
				? 'unsaved draft, deleted on disk'
				: part.draft_status === 'unsaved'
					? 'unsaved draft'
					: null
	);
</script>

{#if label}
	<small class="color_c_60" title="the prompt sends this unsaved draft, not the file on disk">
		({label})
	</small>
{/if}
