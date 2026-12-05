<script lang="ts">
	import { resolve } from '$app/paths';

	import { frontend_context } from './frontend.svelte.ts';
	import { PROJECT_DEGRADED_NOTICE } from './project_helpers.ts';

	/*

	The open projects, each a button that makes it the active one, and a link to the projects
	page — the auxbar's list and the status bar's project switcher.

	*/

	const {
		onpick
	}: {
		/** Called after a project is picked or the link followed, e.g. to close a popover. */
		onpick?: () => void;
	} = $props();

	const app = frontend_context.get();
</script>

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
					onclick={() => {
						app.intents.project_activate({ root: project.root });
						onpick?.();
					}}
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
<p class="mb_0">
	<a href={resolve('/projects')} onclick={() => onpick?.()}>open and close projects</a>
</p>
