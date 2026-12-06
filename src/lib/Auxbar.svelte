<script lang="ts">
	import { icon_close, icon_project } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import Icon from './Icon.svelte';
	import ProjectList from './ProjectList.svelte';
	import { to_keymap_title_suffix } from './keymap.ts';
	import { create_pane_focus } from './pane_focus.svelte.ts';

	/*

	The auxbar, the frame's right pane (`Dashboard` places it): the open projects, to switch
	the active one, as the status bar's switcher lists them — until a view of its own.

	*/

	const app = frontend_context.get();

	const hide_title = `hide the auxbar${to_keymap_title_suffix('auxbar_toggle')}`;

	const pane_focus = create_pane_focus(() => app.workspace.panes.auxbar.show);
</script>

<aside class="auxbar unstyled p_md" tabindex="-1" aria-label="auxbar" {@attach pane_focus}>
	<section>
		<div class="row gap_sm mb_xl">
			<h2 class="mt_0 flex:1">
				<Icon data={icon_project} /> projects
			</h2>
			<button
				type="button"
				class="icon-button sized_sm plain"
				aria-label="hide the auxbar"
				title={hide_title}
				onclick={() => app.intents.auxbar_toggle({ show: false })}
			>
				<Icon data={icon_close} />
			</button>
		</div>
		<ProjectList />
	</section>
</aside>

<style>
	.auxbar {
		height: 100%;
		overflow: auto;
		scrollbar-width: thin;
		background: var(--shade_10);
		border-left: var(--border_width) solid var(--border_color);
	}
</style>
