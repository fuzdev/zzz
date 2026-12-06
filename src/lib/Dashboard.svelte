<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onNavigate } from '$app/navigation';

	import { frontend_context } from './frontend.svelte.ts';
	import DashboardNav, { Futureclicks } from './DashboardNav.svelte';
	import Auxbar from './Auxbar.svelte';
	import PaneSplitter from './PaneSplitter.svelte';
	import StatusBar from './StatusBar.svelte';
	import TerminalPanel from './TerminalPanel.svelte';
	import { handle_keymap_keydown } from './keymap.ts';
	import { PaneSizing } from './pane_sizing.svelte.ts';

	/*

	The frame: a grid of the nav, the main area, and the auxbar, each side pane
	beside a splitter, with the panel and its splitter under the main area, over
	the status bar. The routes render in the main area.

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

	const nav = new PaneSizing(() => app.workspace.nav_width);
	const auxbar = new PaneSizing(() => app.workspace.auxbar_width);
	const panel = new PaneSizing(() => app.workspace.panel_height);

	// the logo's futuremode switch, kept while the nav hides
	const futureclicks = new Futureclicks();
	onNavigate((navigation) => futureclicks.navigated(navigation));
</script>

<svelte:window onkeydowncapture={(e) => handle_keymap_keydown(e, app)} />

<div
	class="dashboard"
	style:--nav_width="{nav.size}px"
	style:--auxbar_width="{auxbar.size}px"
	style:--panel_height="{panel.size}px"
>
	{#if app.workspace.show_nav}
		<div class="dashboard-nav" bind:offsetWidth={nav.rendered}>
			<DashboardNav {futureclicks} />
		</div>
		<div class="dashboard-nav-splitter">
			<PaneSplitter
				pane="nav"
				size={nav.splitter_size}
				label="resize the nav"
				onpreview={(w) => (nav.preview = w)}
			/>
		</div>
	{/if}
	<div class="dashboard-main">
		{@render children()}
	</div>
	{#if app.workspace.show_panel}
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
		class:hidden={!app.workspace.show_panel}
		inert={!app.workspace.show_panel}
		bind:offsetHeight={panel.rendered}
	>
		<TerminalPanel />
	</div>
	{#if app.workspace.show_auxbar}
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
		grid-template-columns: auto auto minmax(0, 1fr) auto auto;
		grid-template-rows: minmax(0, 1fr) auto auto auto;
		grid-template-areas:
			'nav nav-splitter main auxbar-splitter auxbar'
			'nav nav-splitter panel-splitter auxbar-splitter auxbar'
			'nav nav-splitter panel auxbar-splitter auxbar'
			'status status status status status';
	}
	.dashboard-nav {
		grid-area: nav;
		/* a pane never takes more than its share of a narrow window */
		width: min(var(--nav_width), 40vw);
		overflow: auto;
		scrollbar-width: thin;
	}
	.dashboard-nav-splitter {
		grid-area: nav-splitter;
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
