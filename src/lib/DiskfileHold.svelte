<!--
@component

Holds the cell of the file at `path` while mounted (`Diskfiles.hold`), so that what it renders can
read it with `Diskfiles.peek`. The hold starts in an effect, so unless the file has a cell already,
the first render sees none, and readers of `peek` rerun as it arrives. For a path that isn't in the
index none arrives, unless the file is indexed later.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	import type { DiskfilePath } from './diskfile_types.ts';
	import { frontend_context } from './frontend.svelte.ts';

	const {
		path,
		children
	}: {
		path: DiskfilePath;
		children: Snippet;
	} = $props();

	const { diskfiles } = frontend_context.get();

	$effect(() => diskfiles.hold(path));
</script>

{@render children()}
