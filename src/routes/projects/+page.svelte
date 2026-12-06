<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';

	import ProjectOpenParam from '#lib/ProjectOpenParam.svelte';
	import { open_route_tab } from '#lib/route_tab.svelte.ts';

	// landed on with `?open=`, the open shows the projects tab only if it opens no file
	const opening = untrack(() => page.url.searchParams.has('open'));

	open_route_tab(() => (opening ? null : { kind: 'view', view: 'projects' }));
</script>

<ProjectOpenParam />
