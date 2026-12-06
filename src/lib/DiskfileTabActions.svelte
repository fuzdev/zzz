<script lang="ts">
	import { icon_double_chevron_left, icon_double_chevron_right } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import { DISKFILE_DETAILS_DRAWER_ID } from './DiskfileDetailsDrawer.svelte';
	import Icon from './Icon.svelte';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import type { FileTabAddress } from './action_specs.ts';

	/*

	A file tab's actions at the end of its group's strip: the details drawer's toggle, while the
	tab has a file to detail.

	*/

	const {
		tab
	}: {
		tab: EditorTab;
		address: FileTabAddress;
	} = $props();

	const app = frontend_context.get();

	const details_title = $derived(
		app.workspace.show_diskfile_details ? 'hide the file details' : 'show the file details'
	);
</script>

{#if tab.diskfile}
	<button
		type="button"
		class="icon-button plain border-radius:0 align-self:flex-start"
		aria-label={details_title}
		title={details_title}
		aria-expanded={app.workspace.show_diskfile_details}
		aria-controls={DISKFILE_DETAILS_DRAWER_ID}
		onclick={() => app.intents.diskfile_details_toggle()}
	>
		<Icon
			data={app.workspace.show_diskfile_details
				? icon_double_chevron_right
				: icon_double_chevron_left}
		/>
	</button>
{/if}
