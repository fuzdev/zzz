<!--
@component

A file tab's actions at the end of its group's strip (`EDITOR_TAB_VIEWS.file`): the details drawer's
toggle, or nothing while the tab has no file to detail.
-->
<script lang="ts">
	import { icon_double_chevron_left, icon_double_chevron_right } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import { DISKFILE_DETAILS_DRAWER_ID } from './DiskfileDetailsDrawer.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import type { EditorTab } from './editor_tab.svelte.ts';

	const {
		tab
	}: {
		tab: EditorTab;
	} = $props();

	const app = frontend_context.get();

	const details_title = $derived(
		app.workspace.show_diskfile_details ? 'hide the file details' : 'show the file details'
	);
</script>

{#if tab.diskfile}
	<button
		type="button"
		class="plain border-radius:0 align-self:flex-start"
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
