<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { onNavigate } from '$app/navigation';
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';
	import Icon from './Icon.svelte';
	import { slide } from 'svelte/transition';

	import { icon_arrow_left, icon_arrow_right, icon_desk, icon_tab } from '@fuzdev/fuz_ui/icons.ts';

	import { logo_zzz } from './logos.ts';
	import NavLink from './NavLink.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import { main_nav_items_default, to_nav_link_href } from './nav.ts';
	import Auxbar, { AUXBAR_BUTTON_FOCUS_KEY } from './Auxbar.svelte';
	import PaneSplitter from './PaneSplitter.svelte';
	import { handle_keymap_keydown, to_keymap_title_suffix } from './keymap.ts';

	/*

	The frame: a grid of the nav, the main area, and the auxbar, each side pane
	beside a splitter, over rows for the panel and the status bar (empty slots
	until their parts land). The routes render in the main area.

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
	const nav_width = $derived(nav_preview ?? app.ui.nav_width);
	const auxbar_width = $derived(auxbar_preview ?? app.ui.auxbar_width);
	// what the panes render at, which a narrow window holds under the app's widths (the CSS cap) —
	// the splitters work from it, so a key or a drag moves what's on screen (0 before layout)
	let nav_rendered = $state.raw(0);
	let auxbar_rendered = $state.raw(0);
	const nav_splitter_width = $derived(
		nav_rendered ? Math.min(app.ui.nav_width, nav_rendered) : app.ui.nav_width
	);
	const auxbar_splitter_width = $derived(
		auxbar_rendered ? Math.min(app.ui.auxbar_width, auxbar_rendered) : app.ui.auxbar_width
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

	const nav_button_title = $derived(
		(app.ui.show_nav ? 'hide the nav' : 'show the nav') + to_keymap_title_suffix('nav_toggle')
	);
	const auxbar_button_title = `show the auxbar — switch projects${to_keymap_title_suffix('auxbar_toggle')}`;
</script>

<svelte:window onkeydowncapture={(e) => handle_keymap_keydown(e, app)} />

<div class="dashboard" style:--nav_width="{nav_width}px" style:--auxbar_width="{auxbar_width}px">
	{#if app.ui.show_nav}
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
				width={nav_splitter_width}
				label="resize the nav"
				onpreview={(w) => (nav_preview = w)}
			/>
		</div>
	{/if}
	<div class="dashboard-main">
		{@render children()}
	</div>
	{#if app.ui.show_auxbar}
		<div class="dashboard-auxbar-splitter">
			<PaneSplitter
				pane="auxbar"
				width={auxbar_splitter_width}
				label="resize the auxbar"
				onpreview={(w) => (auxbar_preview = w)}
			/>
		</div>
		<div class="dashboard-auxbar" bind:offsetWidth={auxbar_rendered}>
			<Auxbar />
		</div>
	{/if}

	<!-- the nav's toggle - TODO the status bar takes it -->
	<button
		type="button"
		class="fixed bottom:0 left:0 icon-button plain border-radius:0 border_top_right_radius_md"
		aria-label={nav_button_title}
		title={nav_button_title}
		onclick={() => app.intents.nav_toggle()}
	>
		<Icon data={app.ui.show_nav ? icon_arrow_left : icon_arrow_right} />
	</button>

	<!-- the auxbar's show button - the files header reserves its footprint with a copy of its
	classes and icon (`DashboardDiskfiles`), so a change here goes there too -->
	{#if !app.ui.show_auxbar}
		<button
			type="button"
			class="fixed top:0 right:0 icon-button plain border-radius:0 border_bottom_left_radius_md"
			aria-label="show the auxbar"
			title={auxbar_button_title}
			onclick={() => app.intents.auxbar_toggle()}
			{@attach (el) => {
				if (app.ui.pending_element_to_focus_key === AUXBAR_BUTTON_FOCUS_KEY) {
					app.ui.pending_element_to_focus_key = null;
					el.focus();
				}
			}}
		>
			<Icon data={icon_desk} />
		</button>
	{/if}
</div>

<style>
	.dashboard {
		position: fixed;
		inset: 0;
		display: grid;
		grid-template-columns: auto auto minmax(0, 1fr) auto auto;
		grid-template-rows: minmax(0, 1fr) auto auto;
		grid-template-areas:
			'nav nav-splitter main auxbar-splitter auxbar'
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
	.dashboard-auxbar-splitter {
		grid-area: auxbar-splitter;
	}
	.dashboard-auxbar {
		grid-area: auxbar;
		width: min(var(--auxbar_width), 40vw);
		min-height: 0;
	}
</style>
