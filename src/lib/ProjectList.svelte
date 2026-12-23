<!--
@component

The status bar's project switcher: the open projects, each a button that makes it the active one,
and a link to the projects view in the sidebar.
-->
<script lang="ts">
	import { frontend_context } from './frontend.svelte.ts';
	import { to_view_href } from './location.ts';
	import { PROJECT_DEGRADED_NOTICE } from './project_helpers.ts';
	import { create_sidebar_link_onclick } from './nav.ts';

	const {
		onpick
	}: {
		/** Called after a project is picked or the link followed, e.g. to close a popover. */
		onpick?: () => void;
	} = $props();

	const app = frontend_context.get();

	const show_projects = create_sidebar_link_onclick(app, 'projects');
</script>

{#if app.projects.items.by_id.size > 0}
	<ul class="unstyled">
		{#each app.projects.items.values as project (project.id)}
			{@const active = project.id === app.projects.active_id}
			<li>
				<button
					type="button"
					class="width:100% gap_sm"
					class:selected={active}
					aria-pressed={active}
					title={active
						? `${project.root_label} is the active project`
						: `make ${project.root_label} the active project`}
					onclick={() => {
						app.intents.project_activate({ root: project.root });
						onpick?.();
					}}
				>
					<span class="flex:1 text-align:left">
						<span class="block">{project.name}</span>
						<span class="block font_size_sm font_family_mono" class:text_50={!active}>
							{project.root_label}
						</span>
					</span>
					{#if project.watch_status === 'degraded'}
						<small class:text_50={!active} title={PROJECT_DEGRADED_NOTICE}>polled</small>
					{/if}
				</button>
			</li>
		{/each}
	</ul>
{:else}
	<p class="text_50">no projects open</p>
{/if}
<p class="mb_0">
	<a
		href={to_view_href(app, 'projects')}
		onclick={(e) => {
			show_projects(e);
			onpick?.();
		}}
	>
		open and close projects
	</a>
</p>
