<script lang="ts">
	import { open_route_tab } from '#lib/route_tab.svelte.ts';

	open_route_tab(() => ({ kind: 'view', view: 'capabilities' }));
</script>
