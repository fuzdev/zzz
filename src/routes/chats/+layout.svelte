<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	import { frontend_context } from '#lib/frontend.svelte.ts';

	const {
		children
	}: {
		children: Snippet;
	} = $props();

	const app = frontend_context.get();

	// the page asks for its view, the chats, in the sidebar
	onMount(() => {
		app.intents.sidebar_toggle({ view: 'chats', show: true });
	});
</script>

{@render children()}
