<script lang="ts">
	import { frontend_context } from '#lib/frontend.svelte.ts';
	import { open_route_tab } from '#lib/route_tab.svelte.ts';
	import { untrack } from 'svelte';

	const app = frontend_context.get();

	// home is the empty editor area — a home tab only beside other tabs, as `view_show` opens it
	open_route_tab(() =>
		untrack(() => app.editor.active_group.ordered_tabs.length)
			? { kind: 'view', view: 'home' }
			: null
	);
</script>
