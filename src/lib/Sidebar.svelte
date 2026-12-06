<script lang="ts">
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';

	import { frontend_context } from './frontend.svelte.ts';
	import DiskfileExplorer from './DiskfileExplorer.svelte';
	import ChatsSidebarView from './ChatsSidebarView.svelte';
	import { create_pane_focus } from './pane_focus.svelte.ts';
	import { to_view_url } from './views.ts';

	/*

	The sidebar, the frame's left pane beside the nav (`Dashboard` places it): the view the rail
	picked (`Workspace.sidebar_view`) — the file explorer, or the chats.

	Until the editor area is in every page, a file tab shows only on the files page, so a file
	the explorer opens from another page goes there — by a click or a key in the explorer; an
	open from its context menu (rendered outside the sidebar) or a file it creates doesn't.

	*/

	const app = frontend_context.get();
	const { capabilities } = app;

	let root: HTMLElement | undefined = $state.raw();

	/** Focuses the sidebar, for the rail's click that shows a view — its content is a Tab away. */
	export const focus = (): void => {
		root?.focus();
	};

	const pane_focus = create_pane_focus(() => app.workspace.panes.sidebar.show);

	onMount(() => {
		void capabilities.init_backend_check();
	});

	/**
	 * Shows the files page after an event in the explorer opened a file in a
	 * tab — checked in a task after the event, once every handler ran (Svelte
	 * delegates them to the root, and a microtask would run between
	 * listeners), by the `tab_open` calls recorded since it started.
	 */
	const onevent_capture = (): void => {
		const seq_before = app.recent_intents.entries.at(-1)?.seq ?? 0;
		setTimeout(() => {
			if (page.url.pathname === to_view_url('files')) return;
			const opened = app.recent_intents.entries.some(
				(entry) =>
					entry.seq > seq_before && entry.method === 'tab_open' && entry.outcome === 'applied'
			);
			if (opened) app.intents.view_show({ view: 'files' });
		}, 0);
	};
</script>

<aside
	class="sidebar unstyled"
	tabindex="-1"
	aria-label="sidebar"
	bind:this={root}
	{@attach pane_focus}
>
	{#if app.workspace.sidebar_view === 'files'}
		<div
			class="height:100%"
			onclickcapture={onevent_capture}
			onkeydowncapture={onevent_capture}
			role="presentation"
		>
			{#if capabilities.filesystem_available}
				<DiskfileExplorer />
			{:else if capabilities.filesystem_available === false}
				<p class="p_md text_50">the filesystem is not available</p>
			{:else}
				<p class="p_md"><PendingAnimation inline /></p>
			{/if}
		</div>
	{:else}
		<ChatsSidebarView />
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
