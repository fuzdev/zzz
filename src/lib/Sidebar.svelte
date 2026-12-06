<script lang="ts">
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';
	import { onMount, untrack } from 'svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import DiskfileExplorer from './DiskfileExplorer.svelte';
	import ChatsSidebarView from './ChatsSidebarView.svelte';
	import ProjectsSidebarView from './ProjectsSidebarView.svelte';
	import { create_pane_focus } from './pane_focus.svelte.ts';

	/*

	The sidebar, the frame's left pane beside the nav (`Dashboard` places it): the view the rail
	picked (`Workspace.sidebar_view`) — the file explorer, the chats, or the projects.

	*/

	const app = frontend_context.get();
	const { capabilities } = app;

	let root: HTMLElement | undefined = $state.raw();

	// a gesture that showed a view asked for the focus (`Ui.pending_sidebar_focus`): the sidebar
	// takes it, its content a Tab away — after the DOM moved, so past a clicked link it removed
	$effect(() => {
		const el = root;
		if (!el || !app.ui.pending_sidebar_focus) return;
		untrack(() => {
			app.ui.pending_sidebar_focus = false;
			el.focus();
		});
	});

	const pane_focus = create_pane_focus(() => app.workspace.panes.sidebar.show);

	onMount(() => {
		void capabilities.init_backend_check();
	});
</script>

<aside
	class="sidebar unstyled"
	tabindex="-1"
	aria-label="sidebar"
	bind:this={root}
	{@attach pane_focus}
>
	{#if app.workspace.sidebar_view === 'files'}
		<div class="height:100%">
			{#if capabilities.filesystem_available}
				<DiskfileExplorer />
			{:else if capabilities.filesystem_available === false}
				<p class="p_md text_50">the filesystem is not available</p>
			{:else}
				<p class="p_md"><PendingAnimation inline /></p>
			{/if}
		</div>
	{:else if app.workspace.sidebar_view === 'chats'}
		<ChatsSidebarView />
	{:else if app.workspace.sidebar_view === 'projects'}
		<ProjectsSidebarView />
	{/if}
</aside>

<style>
	.sidebar {
		height: 100%;
		overflow: hidden;
		background: var(--shade_10);
		border-right: var(--border_width) solid var(--border_color);
	}
</style>
