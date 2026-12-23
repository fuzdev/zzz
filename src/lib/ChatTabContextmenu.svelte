<!--
@component

A chat tab's context menu (`EDITOR_TAB_VIEWS.chat`): closing the tab, and the chat's own entries
unless it was deleted.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	import type { ChatTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import ChatContextmenu from './ChatContextmenu.svelte';
	import EditorTabCloseContextmenu from './EditorTabCloseContextmenu.svelte';

	const { tab, address, children }: { tab: EditorTab; address: ChatTabAddress; children: Snippet } =
		$props();

	const app = frontend_context.get();

	const chat = $derived(app.chats.items.by_id.get(address.id));
</script>

<EditorTabCloseContextmenu {tab}>
	{#if chat}
		<ChatContextmenu {chat}>
			{@render children()}
		</ChatContextmenu>
	{:else}
		{@render children()}
	{/if}
</EditorTabCloseContextmenu>
