<script lang="ts">
	import { random_item } from '@fuzdev/fuz_util/random.ts';
	import { onMount } from 'svelte';

	import ChatView from './ChatView.svelte';
	import ChatContextmenu from './ChatContextmenu.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import ChatsContextmenu from './ChatsContextmenu.svelte';

	const app = frontend_context.get();
	const { chats, capabilities } = app;

	onMount(() => {
		void capabilities.init_backend_check();
	});
</script>

<!-- `Contextmenu`'s element is `display: contents`, so the layout lives on an inner element -->
<ChatsContextmenu tag="div">
	<div class="flex width:100% height:100%">
		<div class="column-fluid">
			{#if chats.selected}
				<ChatContextmenu chat={chats.selected}>
					<ChatView chat={chats.selected} />
				</ChatContextmenu>
			{:else if chats.items.size}
				<div class="box height:100% flex:1">
					<div class="p_md text-align:center">
						<p>
							select a chat from the list,
							<button
								type="button"
								class="inline palette_d"
								onclick={() => chats.add(undefined, true)}
							>
								create a new chat
							</button>, or
							<button
								type="button"
								class="inline palette_f"
								onclick={() => {
									const chat = random_item(chats.ordered_items);
									void chats.navigate_to(chat.id);
								}}
							>
								go fish
							</button>?
						</p>
					</div>
				</div>
			{:else}
				<div class="box height:100%">
					<p>
						no chats yet,
						<button
							type="button"
							class="inline palette_d"
							onclick={() => chats.add(undefined, true)}
						>
							create a new chat
						</button>?
					</p>
				</div>
			{/if}
		</div>
	</div>
</ChatsContextmenu>
