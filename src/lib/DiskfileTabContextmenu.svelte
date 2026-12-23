<!--
@component

A file tab's context menu (`EDITOR_TAB_VIEWS.file`): the file's, with "reveal in tree".
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	import type { FileTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import DiskfileContextmenu from './DiskfileContextmenu.svelte';

	const { tab, address, children }: { tab: EditorTab; address: FileTabAddress; children: Snippet } =
		$props();
</script>

<DiskfileContextmenu path={address.path} {tab} reveal_in_tree>
	{@render children()}
</DiskfileContextmenu>
