<script lang="ts">
	import type { FileTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import DiskfileView from './DiskfileView.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import { to_file_tab_address } from './tab_address.ts';

	/*

	A file tab's body (`EDITOR_TAB_VIEWS.file`): the file's view, or a note when the tab has no cell.
	The view is given the tab, whose view state (the markdown mode, the compare, the caret and scroll)
	it reads and keeps.

	*/

	const { tab, address }: { tab: EditorTab; address: FileTabAddress } = $props();

	const app = frontend_context.get();
	const { diskfiles } = app;

	const diskfile = $derived(diskfiles.peek(address.path));
</script>

{#if diskfile}
	<DiskfileView
		{diskfile}
		{tab}
		onmodified={(path) => app.editor.handle_modified(to_file_tab_address(path))}
	/>
{:else}
	<!-- TODO think this through - maybe the tabs should be more flexible than 1:1 with a diskfile? maybe `DiskfileView` should have UI to create a file if there is none? -->
	<div class="box height:100%">
		<p>Something went wrong, this tab has no diskfile</p>
	</div>
{/if}
