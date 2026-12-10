<script lang="ts">
	import { icon_close } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { to_keymap_title_suffix } from './keymap.ts';
	import { create_pane_focus } from './pane_focus.svelte.ts';

	/*

	The auxbar, the frame's right pane (`Dashboard` places it): empty until a view of its own — a
	chat beside the editor is planned for it. The projects moved to the sidebar's projects view.

	*/

	const app = frontend_context.get();

	const hide_title = `hide the auxbar${to_keymap_title_suffix('auxbar_toggle')}`;

	const pane_focus = create_pane_focus(() => app.workspace.panes.auxbar.show);
</script>

<aside class="auxbar unstyled p_md" tabindex="-1" aria-label="auxbar" {@attach pane_focus}>
	<section>
		<div class="row gap_sm">
			<p class="flex:1 text_50 mb_0">nothing here yet — a chat beside the editor is planned</p>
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
