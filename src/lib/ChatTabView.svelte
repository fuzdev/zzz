<script lang="ts">
	import { onMount } from 'svelte';

	import type { ChatTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import ChatContextmenu from './ChatContextmenu.svelte';
	import ChatView from './ChatView.svelte';

	/** A chat tab's body (`EDITOR_TAB_VIEWS.chat`): the chat, or word that it was deleted. */
	const { address }: { tab: EditorTab; address: ChatTabAddress } = $props();

	const app = frontend_context.get();

	const chat = $derived(app.chats.items.by_id.get(address.id));

	onMount(() => {
		void app.capabilities.init_backend_check();
	});
</script>

{#if chat}
	<ChatContextmenu {chat}>
		<ChatView {chat} />
	</ChatContextmenu>
{:else}
	<div class="box height:100%">
		<p>this chat was deleted</p>
	</div>
{/if}
