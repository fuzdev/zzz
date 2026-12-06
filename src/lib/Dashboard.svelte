<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { onNavigate } from '$app/navigation';
	import { page } from '$app/state';

	import { frontend_context } from './frontend.svelte.ts';
	import DashboardNav, { Futureclicks } from './DashboardNav.svelte';
	import Auxbar from './Auxbar.svelte';
	import PaneSplitter from './PaneSplitter.svelte';
	import StatusBar from './StatusBar.svelte';
	import TerminalPanel from './TerminalPanel.svelte';
	import { handle_keymap_keydown } from './keymap.ts';
	import { PaneSizing } from './pane_sizing.svelte.ts';
	import Sidebar from './Sidebar.svelte';
	import type { SidebarViewName } from './action_specs.ts';
	import EditorGroupView from './EditorGroupView.svelte';
	import { is_workbench_route } from './views.ts';

	/*

	The frame: a grid of the nav (the icon rail), the sidebar, the main area, and
	the auxbar, each side pane beside a splitter, with the panel and its splitter
	under the main area, over the status bar. The main area is the editor area on every route but
	the few outside the workbench (`is_workbench_route`), which render whole there; a workbench
	route renders nothing of its own — it names a location, which `LocationSync` shows.

	The hidden panel stays mounted, laid over the main area's bottom at its
	size, invisible and inert, so its terminals keep parsing at the size they
	show at.

	*/

	const {
		children
	}: {
		children: Snippet;
	} = $props();

	const app = frontend_context.get();

	const workbench = $derived(is_workbench_route(page.route.id));

	const { panes } = $derived(app.workspace);
	const sidebar = new PaneSizing(() => panes.sidebar.size);
	const auxbar = new PaneSizing(() => panes.auxbar.size);
	const panel = new PaneSizing(() => panes.panel.size);

	let sidebar_view: Sidebar | undefined = $state.raw();

	/**
	 * The rail's click on a view: shows it in the sidebar and focuses it, or
	 * hides the sidebar when it shows it already.
	 */
	const show_view = (view: SidebarViewName): void => {
		const { show } = app.intents.sidebar_toggle({ view });
		if (show) void tick().then(() => sidebar_view?.focus());
	};

	// the logo's futuremode switch, kept while the nav hides
	const futureclicks = new Futureclicks();
	onNavigate((navigation) => futureclicks.navigated(navigation));
</script>

<svelte:window onkeydowncapture={(e) => handle_keymap_keydown(e, app, workbench)} />

<!-- a link's navigation is a location change: the panes keep their scroll (`LocationSync`) -->
<div
	class="dashboard"
	data-sveltekit-reset="false"
	style:--sidebar_width="{sidebar.size}px"
	style:--auxbar_width="{auxbar.size}px"
	style:--panel_height="{panel.size}px"
>
	{#if app.workspace.show_nav}
		<div class="dashboard-nav">
			<DashboardNav {futureclicks} onshow_view={show_view} />
		</div>
	{/if}
	{#if panes.sidebar.show}
		<div class="dashboard-sidebar" bind:offsetWidth={sidebar.rendered}>
			<Sidebar bind:this={sidebar_view} />
		</div>
		<div class="dashboard-sidebar-splitter">
			<PaneSplitter
				pane="sidebar"
				size={sidebar.splitter_size}
				label="resize the sidebar"
				onpreview={(w) => (sidebar.preview = w)}
			/>
		</div>
	{/if}
	<div class="dashboard-main">
		{#if workbench}
			<EditorGroupView group={app.editor.active_group} />
			{@render children()}
		{:else}
			<div class="height:100% overflow:auto">
				{@render children()}
			</div>
		{/if}
	</div>
	{#if panes.panel.show}
		<div class="dashboard-panel-splitter">
			<PaneSplitter
				pane="panel"
				size={panel.splitter_size}
				label="resize the panel"
				onpreview={(h) => (panel.preview = h)}
			/>
		</div>
	{/if}
	<div
		class="dashboard-panel"
		class:hidden={!panes.panel.show}
		inert={!panes.panel.show}
		bind:offsetHeight={panel.rendered}
	>
		<TerminalPanel />
	</div>
	{#if panes.auxbar.show}
		<div class="dashboard-auxbar-splitter">
			<PaneSplitter
				pane="auxbar"
				size={auxbar.splitter_size}
				label="resize the auxbar"
				onpreview={(w) => (auxbar.preview = w)}
			/>
		</div>
		<div class="dashboard-auxbar" bind:offsetWidth={auxbar.rendered}>
			<Auxbar />
		</div>
	{/if}

	<div class="dashboard-status">
		<StatusBar />
	</div>
</div>

<style>
	.dashboard {
		position: fixed;
		inset: 0;
		display: grid;
		grid-template-columns: auto auto auto minmax(0, 1fr) auto auto;
		grid-template-rows: minmax(0, 1fr) auto auto auto;
		grid-template-areas:
			'nav sidebar sidebar-splitter main auxbar-splitter auxbar'
			'nav sidebar sidebar-splitter panel-splitter auxbar-splitter auxbar'
			'nav sidebar sidebar-splitter panel auxbar-splitter auxbar'
			'status status status status status status';
	}
	.dashboard-nav {
		grid-area: nav;
		min-height: 0;
		overflow: auto;
		scrollbar-width: thin;
	}
	.dashboard-sidebar {
		grid-area: sidebar;
		/* a pane never takes more than its share of a narrow window */
		width: min(var(--sidebar_width), 40vw);
		min-height: 0;
	}
	.dashboard-sidebar-splitter {
		grid-area: sidebar-splitter;
	}
	.dashboard-main {
		grid-area: main;
		min-width: 0;
		min-height: 0;
	}
	.dashboard-panel-splitter {
		grid-area: panel-splitter;
		display: grid;
	}
	.dashboard-panel {
		grid-area: panel;
		min-width: 0;
		/* a pane never takes more than its share of a short window */
		height: min(var(--panel_height), 70vh);
	}
	/* hidden, laid over the main area's bottom at its size: an absolutely placed grid item's box
	is its grid area, so it keeps the main area's width */
	.dashboard-panel.hidden {
		grid-area: main;
		position: absolute;
		inset: auto 0 0 0;
		visibility: hidden;
	}
	.dashboard-auxbar-splitter {
		grid-area: auxbar-splitter;
	}
	.dashboard-status {
		grid-area: status;
		min-width: 0;
		display: grid;
	}
	.dashboard-auxbar {
		grid-area: auxbar;
		width: min(var(--auxbar_width), 40vw);
		min-height: 0;
	}
</style>
