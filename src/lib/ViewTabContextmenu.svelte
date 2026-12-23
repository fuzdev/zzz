<!--
@component

A view tab's context menu (`EDITOR_TAB_VIEWS`): closing the tab.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	import type { EditorTab } from './editor_tab.svelte.ts';
	import EditorTabCloseContextmenu from './EditorTabCloseContextmenu.svelte';

	const { tab, children }: { tab: EditorTab; children: Snippet } = $props();
</script>

<EditorTabCloseContextmenu {tab}>
	{@render children()}
</EditorTabCloseContextmenu>
