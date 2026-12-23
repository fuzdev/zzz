<!--
@component

The app's root: sets `app` in context (`frontend_context`) and renders `children` in the `Dashboard`.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import ThemeRoot from '@fuzdev/fuz_ui/ThemeRoot.svelte';
	import ContextmenuRoot from '@fuzdev/fuz_ui/ContextmenuRoot.svelte';

	import { Frontend, frontend_context } from './frontend.svelte.ts';
	import Dashboard from './Dashboard.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import DiskfileCloseDialog from './DiskfileCloseDialog.svelte';

	// TODO maybe just make this `Zzz`?

	const {
		app,
		children
	}: {
		app: Frontend;
		children: Snippet<[zzz: Frontend]>;
	} = $props();

	// svelte-ignore state_referenced_locally
	frontend_context.set(app);
</script>

<ThemeRoot>
	<ContextmenuRoot>
		<CommandPalette />
		<DiskfileCloseDialog />
		<!-- TODO user-defined pages should be able to control the full page at runtime -->
		<Dashboard>
			{@render children(app)}
		</Dashboard>
	</ContextmenuRoot>
</ThemeRoot>
