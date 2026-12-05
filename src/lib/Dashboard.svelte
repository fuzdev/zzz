<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { onNavigate } from '$app/navigation';
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';
	import { slide } from 'svelte/transition';

	import { icon_tab } from '@fuzdev/fuz_ui/icons.ts';

	import { logo_zzz } from './logos.ts';
	import NavLink from './NavLink.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import { main_nav_items_default, to_nav_link_href } from './nav.ts';
	import Auxbar from './Auxbar.svelte';
	import PaneSplitter from './PaneSplitter.svelte';
	import StatusBar from './StatusBar.svelte';
	import TerminalPanel from './TerminalPanel.svelte';
	import { handle_keymap_keydown } from './keymap.ts';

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

	// a splitter's drag shows its width here before it ends in one `pane_resize`
	let nav_preview: number | null = $state.raw(null);
	let auxbar_preview: number | null = $state.raw(null);
	let panel_preview: number | null = $state.raw(null);
	const nav_width = $derived(nav_preview ?? app.workspace.nav_width);
	const auxbar_width = $derived(auxbar_preview ?? app.workspace.auxbar_width);
	const panel_height = $derived(panel_preview ?? app.workspace.panel_height);
	// what the panes render at, which a narrow window holds under the app's widths (the CSS cap) —
	// the splitters work from it, so a key or a drag moves what's on screen (0 before layout)
	let nav_rendered = $state.raw(0);
	let auxbar_rendered = $state.raw(0);
	let panel_rendered = $state.raw(0);
	const nav_splitter_width = $derived(
		nav_rendered ? Math.min(app.workspace.nav_width, nav_rendered) : app.workspace.nav_width
	);
	const auxbar_splitter_width = $derived(
		auxbar_rendered
			? Math.min(app.workspace.auxbar_width, auxbar_rendered)
			: app.workspace.auxbar_width
	);
	const panel_splitter_height = $derived(
		panel_rendered
			? Math.min(app.workspace.panel_height, panel_rendered)
			: app.workspace.panel_height
	);

	let futureclicks = $state.raw(0);
	const FUTURECLICKS = 3;
	// Track if futureclicks has been activated at least once
	let futureclicks_activated = $state.raw(false);
	onNavigate((navigation) => {
		// Only reset clicks when navigating away from the root page
		// and we're not already in activated state
		if (
			!futureclicks_activated &&
			navigation.from?.route.id === '/' &&
			navigation.to?.route.id !== '/'
		) {
			futureclicks = 0;
		}
	});

	const dashboard_nav_items = $derived.by(() => {
		const nav_items = structuredClone(main_nav_items_default);

		if (app.futuremode) {
			const main_section = nav_items.find((s) => s.group === 'main');
			if (main_section) {
				main_section.items.unshift({ label: 'tabs', href: resolve('/tabs'), icon: icon_tab });
			}
		}

		return nav_items;
	});
</script>

<svelte:window onkeydowncapture={(e) => handle_keymap_keydown(e, app)} />

<div
	class="dashboard"
	style:--nav_width="{nav_width}px"
	style:--auxbar_width="{auxbar_width}px"
	style:--panel_height="{panel_height}px"
>
	{#if app.workspace.show_nav}
		<div class="dashboard-nav" bind:offsetWidth={nav_rendered}>
			<!-- TODO refactor -->
			<div class="p_sm">
				<!-- TODO support `max_height_100` in fuz_css -->
				<nav class="font_size_lg">
					{#each dashboard_nav_items as section (section.group)}
						{#if section.group === 'main'}
							<div class="flex p_sm mb_sm">
								<NavLink
									href={resolve('/')}
									title={app.futuremode ? 'futuremode' : 'home'}
									class="click-effect-scale"
									onclick={() => {
										if (futureclicks_activated) {
											// If already activated once, toggle immediately when on root
											if (page.url.pathname === resolve('/')) {
												app.futuremode = !app.futuremode;
											}
										} else {
											futureclicks++;
											if (futureclicks >= FUTURECLICKS) {
												app.futuremode = !app.futuremode;
												futureclicks_activated = true;
											}
										}
									}}
								>
									<Svg
										data={logo_zzz}
										size="var(--icon_size_md)"
										fill={app.futuremode ? 'var(--palette_h_50)' : undefined}
										style="transition: transform 200ms ease"
										class={app.futuremode ? 'transform:scaleX(-1)' : ''}
									/>
								</NavLink>
							</div>
						{:else}
							<div class="font_size_xl font_family_serif mt_xl7 mb_md text_70">
								{section.group}
							</div>
						{/if}

						{#each section.items as link (link.label)}
							<div transition:slide>
								<NavLink href={to_nav_link_href(app, link.label, link.href)}>
									{#snippet children(selected)}
										<span class="icon-xs">
											<Svg
												data={link.icon}
												fill={selected ? 'var(--link_color)' : 'var(--text_90)'}
												size="var(--icon_size_xs)"
											/>
										</span>
										{link.label}
									{/snippet}
								</NavLink>
							</div>
						{/each}
					{/each}
				</nav>
			</div>
		</div>
		<div class="dashboard-nav-splitter">
			<PaneSplitter
				pane="nav"
				size={nav_splitter_width}
				label="resize the nav"
				onpreview={(w) => (nav_preview = w)}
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
				size={panel_splitter_height}
				label="resize the panel"
				onpreview={(h) => (panel_preview = h)}
			/>
		</div>
	{/if}
	<div
		class="dashboard-panel"
		class:hidden={!app.workspace.show_panel}
		inert={!app.workspace.show_panel}
		bind:offsetHeight={panel_rendered}
	>
		<TerminalPanel />
	</div>
	{#if app.workspace.show_auxbar}
		<div class="dashboard-auxbar-splitter">
			<PaneSplitter
				pane="auxbar"
				size={auxbar_splitter_width}
				label="resize the auxbar"
				onpreview={(w) => (auxbar_preview = w)}
			/>
		</div>
		<div class="dashboard-auxbar" bind:offsetWidth={auxbar_rendered}>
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
