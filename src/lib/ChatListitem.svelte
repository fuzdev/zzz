<script lang="ts">
	import NavLink from './NavLink.svelte';
	import { to_tab_href } from './location.ts';
	import ChatContextmenu from './ChatContextmenu.svelte';
	import { icon_chat } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import type { Chat } from './chat.svelte.ts';
	import { create_chat_link_onclick } from './nav.ts';

	const {
		chat,
		selected
	}: {
		chat: Chat;
		selected?: boolean | undefined;
	} = $props();
</script>

<ChatContextmenu {chat}>
	<NavLink
		href={to_tab_href(chat.app, { kind: 'chat', id: chat.id })}
		{selected}
		onclick={create_chat_link_onclick(chat.app, chat.id)}
		class="justify-content:space-between"
		style="min-height: 0;"
	>
		<div class="ellipsis">
			<Icon data={icon_chat} />&nbsp;
			<span>{chat.name}</span>
		</div>
		{#if chat.threads.length}<small>{chat.threads.length}</small>{/if}
	</NavLink>
</ChatContextmenu>
