<script lang="ts">
	import { onMount } from 'svelte';
	import { on } from 'svelte/events';

	import { frontend_context } from './frontend.svelte.ts';

	/*

	Saves the window's workspaces as they change: renders nothing. Each resumed workspace's
	snapshot is read in an effect of its own, so a change to it schedules its debounced save
	(`Workspaces.save`, which skips one that matches what's saved or already waits); a page hiding
	sends what's waiting, the shown tabs' caret and scroll taken first (`Workspaces.flush`) — the
	last chance before an unload, though a request sent then may not land.

	*/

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
