<script lang="ts">
	import { onMount } from 'svelte';

	import { frontend_context } from '#lib/frontend.svelte.ts';

	const app = frontend_context.get();

	// the page asks for its view, the explorer, in the sidebar; a file shows in its tab
	onMount(() => {
		app.intents.sidebar_toggle({ view: 'files', show: true });
	});
</script>
