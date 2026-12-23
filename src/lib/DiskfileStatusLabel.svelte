<!--
@component

A file's name in a row, then its markers. The first that applies of `(deleted)`, `(project closed)`,
and `(not indexed)` shows (`DiskfileStatus`), then `●` for unsaved changes, colored when the file also
changed on disk. Only the name truncates.

The markers are hidden from assistive tech, so the row's accessible name has to say them
(`to_diskfile_status_label`).
-->
<script lang="ts">
	import type { DiskfileStatus } from './diskfile_helpers.ts';

	const {
		label,
		status
	}: {
		label: string | null | undefined;
		status: DiskfileStatus;
	} = $props();
</script>

<span class="ml_xs ellipsis" class:deleted={status.deleted}>
	{label}
</span>
{#if status.deleted}
	<span class="ml_xs color_c_60" aria-hidden="true">(deleted)</span>
{:else if status.dormant}
	<span class="ml_xs text_50" aria-hidden="true">(project closed)</span>
{:else if status.uncovered}
	<span class="ml_xs text_50" aria-hidden="true">(not indexed)</span>
{/if}
{#if status.dirty}
	<span class="ml_xs" class:color_c_50={status.conflict} aria-hidden="true">●</span>
{/if}

<style>
	.deleted {
		text-decoration: line-through;
	}
</style>
