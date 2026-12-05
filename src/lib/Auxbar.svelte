<script module lang="ts">
	/** `Ui.pending_element_to_focus_key` value that hands focus back to the auxbar's show button. */
	export const AUXBAR_BUTTON_FOCUS_KEY = 'auxbar_button';
</script>

<script lang="ts">
	import type { Attachment } from 'svelte/attachments';

	import { resolve } from '$app/paths';
	import { icon_close, icon_project } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import Icon from './Icon.svelte';
	import { PROJECT_DEGRADED_NOTICE } from './project_helpers.ts';
	import { to_keymap_title_suffix } from './keymap.ts';

	/*

	The auxbar, the frame's right pane (`Dashboard` places it): the open projects, to switch
	the active one — until the status bar's switcher, and a view of its own.

	*/

	const app = frontend_context.get();

	const hide_title = `hide the auxbar${to_keymap_title_suffix('auxbar_toggle')}`;

	// the show button is removed while the auxbar shows, so opening it from the button would drop
	// focus to `body` — take it instead, and on close hand it back to the button if it was inside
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
		{#if app.projects.items.by_id.size > 0}
			<ul class="unstyled">
				{#each app.projects.items.values as project (project.id)}
					<li>
						<button
							type="button"
							class="width:100% gap_sm"
							class:selected={project.id === app.projects.active_id}
							aria-pressed={project.id === app.projects.active_id}
							title={project.id === app.projects.active_id
								? `${project.root} is the active project`
								: `make ${project.root} the active project`}
							onclick={() => app.intents.project_activate({ root: project.root })}
						>
							<span class="flex:1 text-align:left">
								<span class="block">{project.name}</span>
								<span class="block font_size_sm font_family_mono text_50">
									{project.root}
								</span>
							</span>
							{#if project.watch_status === 'degraded'}
								<small class="text_50" title={PROJECT_DEGRADED_NOTICE}>polled</small>
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text_50">no projects open</p>
		{/if}
		<p><a href={resolve('/projects')}>open and close projects</a></p>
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
