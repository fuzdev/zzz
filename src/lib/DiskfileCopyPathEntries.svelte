<!--
@component

The copy entries of a file's or folder's context menu: its absolute path, its path relative to the
innermost indexed root holding it, left out when there's none, and its name
(`to_diskfile_copy_paths`).
-->
<script lang="ts">
	import { frontend_context } from './frontend.svelte.ts';
	import ContextmenuCopyEntry from '@fuzdev/fuz_ui/ContextmenuCopyEntry.svelte';
	import { to_diskfile_copy_paths } from './diskfile_helpers.ts';

	const {
		path,
		root = false
	}: {
		/** A file's path, or a folder's with a trailing `/`. */
		path: string;
		/** Whether `path` is an indexed root's own row, which offers only its path. */
		root?: boolean | undefined;
	} = $props();

	const { diskfiles } = frontend_context.get();

	const copies = $derived(to_diskfile_copy_paths(path, diskfiles.indexed_roots));
</script>

<ContextmenuCopyEntry content={copies.absolute} label="copy path" />
{#if !root}
	{#if copies.relative}
		<ContextmenuCopyEntry content={copies.relative} label="copy relative path" />
	{/if}
	<ContextmenuCopyEntry content={copies.name} label="copy name" />
{/if}
