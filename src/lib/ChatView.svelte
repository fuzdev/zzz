<script lang="ts">
	import { slide } from 'svelte/transition';
	import Details from '@fuzdev/fuz_ui/Details.svelte';
	import ConfirmButton from '@fuzdev/fuz_ui/ConfirmButton.svelte';

	import { Chat } from './chat.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import { icon_chat, icon_delete, icon_thread, icon_view } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import ThreadList from './ThreadList.svelte';
	import ChatViewSimple from './ChatViewSimple.svelte';
	import ChatViewMulti from './ChatViewMulti.svelte';
	import SwapButton from '@fuzdev/fuz_ui/SwapButton.svelte';
	import ChatInitializer from './ChatInitializer.svelte';
	import ChatThreadAddByModel from './ChatThreadAddByModel.svelte';
	import ChatThreadManageByTag from './ChatThreadManageByTag.svelte';
	import EditableText from './EditableText.svelte';

	const app = frontend_context.get();
	const { chats } = app;

	const {
		chat
	}: {
		chat: Chat;
	} = $props();

	const thread_count = $derived(chat.threads.length);

	// TODO the add by model stuff is too noisy/overwhelming, needs some redesign

	// TODO add `presets` section to the top with the custom buttons/sets (accessible via contextmenu)
	// TODO custom buttons section - including quick local, smartest all, all, etc - custom buttons to do common things, compose them with buttons like "fill all" or "fill with tag" or at least drag
</script>

<div class="flex:1 height:100% flex align-items:start">
	<div class="column-fixed">
		{#if chat}
			<section class="column-section" transition:slide>
				<!-- TODO needs work -->
				<div
					class="font_size_lg flex align-items:center"
					title={chat.autoname && chat.init_name_error
						? `auto-naming failed: ${chat.init_name_error}`
						: undefined}
				>
					<Icon data={icon_chat} />
					<EditableText bind:value={() => chat.name, (name) => chat.rename(name)} />
				</div>
				<div class="row">
					<small class="flex:1" title={chat.created_formatted_datetime}>
						created {chat.created_formatted_short_date}
					</small>
					<div class="row gap_xs py_xs">
						{#if thread_count}
							<SwapButton
								swapped={chat.view_mode === 'simple'}
								onclick={() => (chat.view_mode = chat.view_mode === 'simple' ? 'multi' : 'simple')}
								class="plain sized_sm"
								title="show the chat in the simple view"
								swapped_attrs={{ title: 'show the chat in the multi view' }}
							>
								<Icon data={icon_view} class="mr_xs" />show simple
								{#snippet swapped_children()}
									<Icon data={icon_view} class="mr_xs" />show multi
								{/snippet}
							</SwapButton>
						{/if}
						<ConfirmButton
							onconfirm={() => chat.id && chats.remove(chat.id)}
							title="delete chat {'"' + chat.name + '"'}"
							class="plain"
						>
							<Icon data={icon_delete} />
							{#snippet popover_button_content()}<Icon data={icon_delete} />{/snippet}
						</ConfirmButton>
					</div>
				</div>
			</section>
		{/if}

		{#if thread_count && (chat.view_mode !== 'simple' || thread_count > 1)}
			<section class="column-section">
				<header
					class="mt_0 mb_lg font_size_lg flex justify-content:space-between"
					title="threads are the individual threads of conversation in a chat -- each chat can have many threads, comprising its history"
				>
					<span><Icon data={icon_thread} /> threads</span><span>{thread_count}</span>
				</header>
				<ThreadList {chat} />
			</section>
			<!-- TODO consider a UX that lets users pin arbitrary prompts/parts/etc to each chat -->
		{/if}

		{#if chat.view_mode === 'multi'}
			<Details>
				{#snippet summary()}manage threads{/snippet}
				<section class="column-section">
					<ChatThreadAddByModel {chat} />
				</section>
				<section class="column-section">
					<ChatThreadManageByTag {chat} />
				</section>
			</Details>
		{/if}
	</div>

	{#if !thread_count}
		<div class="column-fluid p_md">
			<ChatInitializer {chat} oninit={(chat_id) => chats.show(chat_id, true)} />
		</div>
	{:else if chat.view_mode === 'simple'}
		<ChatViewSimple {chat} thread={chat.current_thread} />
	{:else}
		<ChatViewMulti {chat} />
	{/if}
</div>
