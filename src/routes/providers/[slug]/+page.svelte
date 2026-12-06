<script lang="ts">
	import { open_route_tab } from '#lib/route_tab.svelte.ts';

	const { params } = $props();

	open_route_tab(() => ({ kind: 'view', view: 'providers', id: params.slug }));
</script>
