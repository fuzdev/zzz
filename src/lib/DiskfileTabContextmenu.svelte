<script lang="ts">
	import type { Snippet } from 'svelte';

	import type { FileTabAddress } from './action_specs.ts';
	import DiskfileContextmenu from './DiskfileContextmenu.svelte';

	/** A file tab's context menu (`EDITOR_TAB_VIEWS.file`) — the file's, with "reveal in tree". */
	const { address, children }: { address: FileTabAddress; children: Snippet } = $props();
</script>

<DiskfileContextmenu path={address.path} reveal_in_tree>
	{@render children()}
</DiskfileContextmenu>
