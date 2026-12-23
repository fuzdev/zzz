<!--
@component

The sidebar's chats view: a new chat, the chat list, and the backend's state while it isn't
available.
-->
<script lang="ts">
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';
	import { onMount } from 'svelte';
	import { icon_add, icon_sort } from '@fuzdev/fuz_ui/icons.ts';

	import ChatList from './ChatList.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import ChatsContextmenu from './ChatsContextmenu.svelte';
	import TutorialForDatabase from './TutorialForDatabase.svelte';
	import TutorialForChats from './TutorialForChats.svelte';
	import ErrorMessage from './ErrorMessage.svelte';

	const app = frontend_context.get();
	const { chats, capabilities } = app;

	onMount(() => {
		void capabilities.init_backend_check();
	});
</script>

<!-- `Contextmenu`'s element is `display: contents`, so the layout lives on an inner element -->
<ChatsContextmenu tag="div">
	<div class="height:100% overflow:auto scrollbar-width:thin">
		<div class="p_sm">
			<div class="row gap_xs2 mb_xs pl_xs2">
				<button
					class="plain flex:1 justify-content:start"
					type="button"
					onclick={() => chats.add(undefined, true)}
				>
					<Icon data={icon_add} />&nbsp; new chat
				</button>
				{#if chats.items.size > 1}
					<button
						type="button"
						class="plain sized_sm selectable deselectable"
						class:selected={chats.show_sort_controls}
						title="toggle sort controls"
						onclick={() => chats.toggle_sort_controls()}
					>
						<Icon data={icon_sort} />
					</button>
				{/if}
			</div>
			{#if chats.items.size}
				<ChatList />
			{/if}
		</div>
		<TutorialForDatabase />
		<TutorialForChats />

		{#if capabilities.backend_available === false}
			<div class="box mt_lg">
				<ErrorMessage>
					<p>
						Server is not available. Chats require a server connection to communicate with AI
						models.
					</p>
					<p class="mt_md">
						<button
							type="button"
							disabled={capabilities.backend.status === 'pending'}
							onclick={() => capabilities.check_backend()}
						>
							retry connection
						</button>
					</p>
				</ErrorMessage>
			</div>
		{:else if capabilities.backend_available === null ||
			capabilities.backend_available === undefined
		}
			<div class="box mt_lg">
				<blockquote>
					checking backend connection <PendingAnimation inline />
				</blockquote>
			</div>
		{/if}
	</div>
</ChatsContextmenu>
