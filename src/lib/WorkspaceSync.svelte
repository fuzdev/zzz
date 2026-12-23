<!--
@component

Saves the window's workspaces as they change; renders nothing. A change to a resumed workspace
schedules its debounced save (`Workspaces.save`). When the page hides, the saves still waiting are
sent at once (`Workspaces.flush`), the last chance before an unload, though a request sent then may
not land.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { on } from 'svelte/events';

	import { frontend_context } from './frontend.svelte.ts';

	const app = frontend_context.get();

	// an effect per workspace, so a change reruns only its own save
	$effect(() => {
		for (const workspace of app.workspaces.all) {
			$effect(() => {
				// reads the status and the snapshot, so a resume or any change reruns it
				app.workspaces.save(workspace);
			});
		}
	});

	onMount(() =>
		on(document, 'visibilitychange', () => {
			if (document.visibilityState === 'hidden') app.workspaces.flush();
		})
	);
</script>
