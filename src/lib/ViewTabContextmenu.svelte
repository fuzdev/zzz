<script lang="ts">
	import type { Snippet } from 'svelte';

	import type { ViewTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import EditorTabCloseContextmenu from './EditorTabCloseContextmenu.svelte';

	/** A view tab's context menu (`EDITOR_TAB_VIEWS.view`) — closing it. */
	const { tab, children }: { tab: EditorTab; address: ViewTabAddress; children: Snippet } =
		$props();
</script>

<EditorTabCloseContextmenu {tab}>
	{@render children()}
</EditorTabCloseContextmenu>
