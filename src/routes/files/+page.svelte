<script lang="ts">
	import { onMount } from 'svelte';

	import DashboardDiskfiles from '#lib/DashboardDiskfiles.svelte';
	import { frontend_context } from '#lib/frontend.svelte.ts';

	const app = frontend_context.get();

	// the page asks for its view, the explorer, in the sidebar
	onMount(() => {
		app.intents.sidebar_toggle({ view: 'files', show: true });
	});
</script>

<DashboardDiskfiles />
