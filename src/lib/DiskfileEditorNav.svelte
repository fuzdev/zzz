<script lang="ts">
	import { icon_refresh } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from './Icon.svelte';
	import type { DiskfileEditorState } from './diskfile_editor_state.svelte.ts';

	const {
		editor_state
	}: {
		editor_state: DiskfileEditorState;
	} = $props();
</script>

<div class="flex gap_xs align-items:center">
	<button
		type="button"
		class="icon-button plain p_xs border_radius_lg"
		title="refresh from disk"
		onclick={() => {
			// TODO need to implement the server action to refresh the content from disk
			editor_state;
		}}
		disabled
	>
		<Icon data={icon_refresh} />
	</button>
</div>
