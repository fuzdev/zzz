<script module lang="ts">
	import type { onNavigate } from '$app/navigation';

	/** What `onNavigate` hands its callback. */
	type OnNavigateEvent = Parameters<Parameters<typeof onNavigate>[0]>[0];

	/**
	 * The logo's futuremode switch: three clicks turn futuremode on, and once
	 * they have, one click on home toggles it. `Dashboard` owns it, so it
	 * outlives the nav hiding.
	 */
	export class Futureclicks {
		static readonly CLICKS = 3;

		count: number = $state.raw(0);
		/** Whether the clicks have switched futuremode once. */
		activated: boolean = $state.raw(false);

		/**
		 * Counts a click on the logo.
		 *
		 * @param on_home - whether the page shown is home
		 * @returns whether the click switches futuremode
		 */
		clicked(on_home: boolean): boolean {
			if (this.activated) return on_home;
			this.count++;
			if (this.count < Futureclicks.CLICKS) return false;
			this.activated = true;
			return true;
		}

		/** Leaving home before the switch starts the count over. */
		navigated(navigation: OnNavigateEvent): void {
			if (!this.activated && navigation.from?.route.id === '/' && navigation.to?.route.id !== '/') {
				this.count = 0;
			}
		}
	}
</script>

<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';

	import { logo_zzz } from '@fuzdev/fuz_ui/logos.ts';
	import NavLink from './NavLink.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import { SidebarViewName } from './action_specs.ts';
	import { EXPERIMENTAL_VIEW_NAMES, RAIL_PAGE_VIEW_NAMES, VIEWS } from './views.ts';
	import { to_view_href } from './location.ts';
	import { create_view_link_onclick } from './nav.ts';

	/*

	The frame's nav, an icon rail (`Dashboard` places it): the logo, home and futuremode's
	switch; the sidebar's views, a click showing one or hiding the one shown; futuremode's
	experimental pages; then at its foot the other pages, each opening its tab, and settings.

	*/

	const {
		futureclicks,
		onshow_view
	}: {
		futureclicks: Futureclicks;
		/** Shows a view in the sidebar, or hides the sidebar when it shows it already. */
		onshow_view: (view: SidebarViewName) => void;
	} = $props();

	const app = frontend_context.get();

	const { panes, sidebar_view } = $derived(app.workspace);

	// home: a home tab beside other tabs, the empty area's content (`view_show`)
	const show_home = create_view_link_onclick(app, 'home');
</script>

<nav class="rail" aria-label="nav">
	<NavLink
		href={to_view_href(app, 'home')}
		title={app.futuremode ? 'futuremode' : 'home'}
		class="rail-item click-effect-scale"
		onclick={(e) => {
			if (futureclicks.clicked(page.url.pathname === resolve('/'))) {
				app.futuremode = !app.futuremode;
			}
			show_home(e);
		}}
	>
		<Svg
			data={logo_zzz}
			size="var(--icon_size_sm)"
			fill={app.futuremode ? 'var(--palette_h_50)' : undefined}
			style="transition: transform 200ms ease"
			class={app.futuremode ? 'transform:scaleX(-1)' : ''}
		/>
	</NavLink>
	{#each SidebarViewName.def as view (view)}
		{@const { label, icon } = VIEWS[view]}
		{@const shown = panes.sidebar.show && sidebar_view === view}
		<button
			type="button"
			class="rail-item icon-button plain selectable"
			class:selected={shown}
			aria-label={label}
			title={label}
			aria-pressed={shown}
			onclick={() => onshow_view(view)}
		>
			<Icon data={icon} />
		</button>
	{/each}
	{#if app.futuremode}
		{#each EXPERIMENTAL_VIEW_NAMES as view (view)}
			{@const { label, icon } = VIEWS[view]}
			<NavLink
				href={to_view_href(app, view)}
				title={label}
				aria-label={label}
				class="rail-item"
				onclick={create_view_link_onclick(app, view)}
			>
				<Icon data={icon} />
			</NavLink>
		{/each}
	{/if}
	<div class="flex:1"></div>
	{#each RAIL_PAGE_VIEW_NAMES as view (view)}
		{@const { label, icon } = VIEWS[view]}
		<NavLink
			href={to_view_href(app, view)}
			title={label}
			aria-label={label}
			class="rail-item"
			onclick={create_view_link_onclick(app, view)}
		>
			<Icon data={icon} />
		</NavLink>
	{/each}
	<NavLink
		href={to_view_href(app, 'settings')}
		title={VIEWS.settings.label}
		aria-label={VIEWS.settings.label}
		class="rail-item"
		onclick={create_view_link_onclick(app, 'settings')}
	>
		<Icon data={VIEWS.settings.icon} />
	</NavLink>
</nav>

<style>
	.rail {
		height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space_xs);
		padding: var(--space_xs);
		font-size: var(--font_size_lg);
		border-right: var(--border_width) solid var(--border_color);
		/* a short window scrolls the rail rather than clipping its foot */
		overflow-y: auto;
		scrollbar-width: none;
	}
</style>
