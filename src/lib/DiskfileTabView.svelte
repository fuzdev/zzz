<script lang="ts">
	import type { FileTabAddress } from './action_specs.ts';
	import DiskfileView from './DiskfileView.svelte';
	import { frontend_context } from './frontend.svelte.ts';

	/*

	A file tab's body (`EDITOR_TAB_VIEWS.file`): the file's view, or a note when the tab has no cell.

	*/

	const { address }: { address: FileTabAddress } = $props();

	const app = frontend_context.get();
	const { diskfiles } = app;

	const diskfile = $derived(diskfiles.peek(address.path));
</script>

{#if diskfile}
	<DiskfileView {diskfile} onmodified={(path) => diskfiles.editor.handle_file_modified(path)} />
{:else}
	<!-- TODO think this through - maybe the tabs should be more flexible than 1:1 with a diskfile? maybe `DiskfileView` should have UI to create a file if there is none? -->
	<div class="box height:100%">
		<p>Something went wrong, this tab has no diskfile</p>
	</div>
{/if}
