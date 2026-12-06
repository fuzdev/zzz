<script lang="ts">
	import Dialog from '@fuzdev/fuz_ui/Dialog.svelte';
	import DialogContent from '@fuzdev/fuz_ui/DialogContent.svelte';
	import { onNavigate } from '$app/navigation';
	import { frontend_context } from './frontend.svelte.ts';
	import Icon from './Icon.svelte';
	import NavLink from './NavLink.svelte';
	import { MAIN_MENU_VIEW_NAMES, VIEWS, to_view_url } from './views.ts';

	/*

	The main menu (the rail's button): the views the rail doesn't show, each a link to its page.

	*/

	const {
		disabled
	}: {
		disabled?: boolean | undefined;
	} = $props();

	const app = frontend_context.get();

	onNavigate(() => {
		if (app.ui.show_main_dialog) app.intents.main_menu_toggle({ show: false });
	});
</script>

{#if !disabled && app.ui.show_main_dialog}
	<Dialog onclose={() => app.intents.main_menu_toggle({ show: false })} align="top">
		<DialogContent class="box">
			<nav class="box p_md" aria-label="main menu">
				<ul class="unstyled">
					{#each MAIN_MENU_VIEW_NAMES as view (view)}
						{@const { label, icon } = VIEWS[view]}
						<li>
							<NavLink href={to_view_url(view)} class="row gap_sm p_sm font_size_lg">
								{#snippet children()}
									<Icon data={icon} />
									{label}
								{/snippet}
							</NavLink>
						</li>
					{/each}
				</ul>
			</nav>
		</DialogContent>
	</Dialog>
{/if}
