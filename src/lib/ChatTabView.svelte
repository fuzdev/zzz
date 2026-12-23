<!--
@component

A chat tab's body (`EDITOR_TAB_VIEWS.chat`): the chat, or word that it was deleted.
-->
<script lang="ts">
	import { onMount } from 'svelte';

	import type { ChatTabAddress } from './action_specs.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import ChatContextmenu from './ChatContextmenu.svelte';
	import ChatView from './ChatView.svelte';

	const { address }: { address: ChatTabAddress } = $props();

	const app = frontend_context.get();

	const chat = $derived(app.chats.items.by_id.get(address.id));

	onMount(() => {
		void app.capabilities.init_backend_check();
	});
</script>

{#if chat}
	<ChatContextmenu {chat}>
		<!-- keyed so component-local state (a name being edited, the editor's clear/restore value, a
		 send in flight) doesn't carry across chats, whose tabs share this instance -->
		{#key chat}
			<ChatView {chat} />
		{/key}
	</ChatContextmenu>
{:else}
	<div class="box height:100%">
		<p>this chat was deleted</p>
	</div>
{/if}
