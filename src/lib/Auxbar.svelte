<script module lang="ts">
	/** `Ui.pending_element_to_focus_key` value that hands focus back to the status bar's auxbar toggle. */
	export const AUXBAR_BUTTON_FOCUS_KEY = 'auxbar_button';
</script>

<script lang="ts">
	import type { Attachment } from 'svelte/attachments';

	import { icon_close, icon_project } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import Icon from './Icon.svelte';
	import ProjectList from './ProjectList.svelte';
	import { to_keymap_title_suffix } from './keymap.ts';

	/*

	The auxbar, the frame's right pane (`Dashboard` places it): the open projects, to switch
	the active one, as the status bar's switcher lists them — until a view of its own.

	*/

	const app = frontend_context.get();

	const hide_title = `hide the auxbar${to_keymap_title_suffix('auxbar_toggle')}`;

	// opened with focus nowhere (`body`), take it; on close, hand it back to the status bar's
	// toggle if it was inside, as removing the pane would drop it to `body`
	const manage_focus: Attachment<HTMLElement> = (el) => {
		const focus_dropped = (): boolean =>
			!document.activeElement || document.activeElement === document.body;
		if (focus_dropped()) el.focus();
		// tracked, not checked at teardown, when the pane may already be detached
		let focused_inside = el.contains(document.activeElement);
		const onfocusin = () => {
			focused_inside = true;
		};
		const onfocusout = (e: FocusEvent) => {
			// no `relatedTarget` means focus dropped to `body`, e.g. as the pane is removed
			if (e.relatedTarget instanceof Node) focused_inside = el.contains(e.relatedTarget);
		};
		el.addEventListener('focusin', onfocusin);
		el.addEventListener('focusout', onfocusout);
		return () => {
			el.removeEventListener('focusin', onfocusin);
			el.removeEventListener('focusout', onfocusout);
			if (focused_inside && (focus_dropped() || el.contains(document.activeElement))) {
				app.ui.pending_element_to_focus_key = AUXBAR_BUTTON_FOCUS_KEY;
			}
		};
	};
</script>

<aside class="auxbar unstyled p_md" tabindex="-1" aria-label="auxbar" {@attach manage_focus}>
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
