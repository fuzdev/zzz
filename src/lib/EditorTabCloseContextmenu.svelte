<!--
@component

Wraps a tab in a context menu that closes it, for every kind but a file's, whose menu has its own
entry (`DiskfileContextmenu`).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Contextmenu from '@fuzdev/fuz_ui/Contextmenu.svelte';
	import ContextmenuEntry from '@fuzdev/fuz_ui/ContextmenuEntry.svelte';
	import { icon_remove } from '@fuzdev/fuz_ui/icons.ts';

	import type { EditorTab } from './editor_tab.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';

	const { tab, children }: { tab: EditorTab; children: Snippet } = $props();

	const app = frontend_context.get();
</script>

<Contextmenu {entries}>
	{@render children()}
</Contextmenu>

{#snippet entries()}
	<ContextmenuEntry
		icon={icon_remove}
		run={() => {
			app.intents.tab_close({ tab: tab.address, group: tab.group.id });
		}}
	>
		<span>close tab</span>
	</ContextmenuEntry>
{/snippet}
