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
	import { slide } from 'svelte/transition';
	import { icon_tab } from '@fuzdev/fuz_ui/icons.ts';

	import { logo_zzz } from './logos.ts';
	import NavLink from './NavLink.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import { main_nav_items_default, to_nav_link_href } from './nav.ts';

	/*

	The frame's nav (`Dashboard` places it): the logo, home and futuremode's switch, over the
	pages' links.

	*/

	const {
		futureclicks
	}: {
		futureclicks: Futureclicks;
	} = $props();

	const app = frontend_context.get();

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
							if (futureclicks.activated) {
								// If already activated once, toggle immediately when on root
								if (page.url.pathname === resolve('/')) {
									app.futuremode = !app.futuremode;
								}
							} else {
								futureclicks.count++;
								if (futureclicks.count >= Futureclicks.CLICKS) {
									app.futuremode = !app.futuremode;
									futureclicks.activated = true;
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
