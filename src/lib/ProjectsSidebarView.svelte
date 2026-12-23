<!--
@component

The sidebar's projects view. Its field opens the project of a file or folder, and an indexed file
in a tab too. Below are the open projects, each to make active or close, and a registry's entries,
the present ones to focus or unfocus.
-->
<script lang="ts">
	import { frontend_context } from './frontend.svelte.ts';
	import { to_home_path } from './diskfile_helpers.ts';
	import type { DiskfileDirectoryPath } from './diskfile_types.ts';
	import type { Project } from './project.svelte.ts';
	import {
		format_project_fallback,
		open_project_path,
		parse_project_path,
		PROJECT_DEGRADED_NOTICE
	} from './project_helpers.ts';
	import { icon_delete, icon_project } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import ProjectRegistryEntries from './ProjectRegistryEntries.svelte';

	const app = frontend_context.get();

	let new_path = $state.raw('');
	let opening = $state.raw(false);
	let error_message: string | null = $state.raw(null);

	const KIND_LABELS: Record<Project['kind'], string> = {
		registry: 'registry',
		git_repo: 'git repo',
		plain_dir: 'directory'
	};

	const handle_open = async (): Promise<void> => {
		if (opening) return;
		const raw = new_path.trim();
		if (!raw) return;

		error_message = null;
		const parsed = parse_project_path(raw, app.home_dir);
		if (!parsed.ok) {
			error_message = parsed.message;
			return;
		}

		opening = true;
		try {
			if ((await open_project_path(app, parsed.path)) !== null) new_path = '';
		} finally {
			opening = false;
		}
	};

	const handle_close = async (root: DiskfileDirectoryPath): Promise<void> => {
		error_message = null;
		const result = await app.close_project(root);
		if (!result.ok)
			error_message = `failed to close ${to_home_path(root, app.home_dir)}: ${result.error.message}`;
	};

	/** Focuses or unfocuses a registry entry of `project`, saying why when it can't. */
	const toggle_focus = async (project: Project, dir: DiskfileDirectoryPath): Promise<void> => {
		error_message = null;
		const unfocus = project.focused.includes(dir);
		const result = unfocus ? await project.unfocus_repo(dir) : await project.focus_repo(dir);
		if (!result.ok) {
			error_message = `failed to ${unfocus ? 'unfocus' : 'focus'} ${to_home_path(dir, app.home_dir)}: ${result.error.message}`;
		}
	};
</script>

<section class="height:100% overflow:auto scrollbar-width:thin" aria-label="projects">
	<div class="p_sm">
		<form
			class="row gap_xs mb_xs"
			onsubmit={(e) => {
				e.preventDefault();
				void handle_open();
			}}
		>
			<input
				type="text"
				bind:value={new_path}
				placeholder="~/dev/project"
				aria-label="a file or folder to open"
				title="a file or folder to open: its project opens — a trusted repos.toml above it, else its git repo, else the folder — and the repo holding it is focused, its files indexed and watched"
				class="flex:1 min-width:0 sized_sm"
				disabled={opening}
			/>
			<button type="submit" class="sized_sm" disabled={opening || !new_path.trim()}>
				{opening ? 'opening…' : 'open'}
			</button>
		</form>
		{#if error_message}
			<p class="color_c_60 font_size_sm">{error_message}</p>
		{:else if app.projects.open_notice}
			{@const { message, error } = app.projects.open_notice}
			<p class="font_size_sm" class:color_c_60={error} class:text_50={!error}>{message}</p>
		{/if}

		{#if app.projects.items.by_id.size === 0}
			<p class="text_50 font_size_sm">
				no projects open — open one above, or run <code>zzz &lt;path&gt;</code>
			</p>
		{:else}
			<ul class="unstyled" aria-label="open projects">
				{#each app.projects.items.values as project (project.id)}
					{@const active = project.id === app.projects.active_id}
					<li class="mb_sm">
						<div class="row gap_xs">
							<button
								type="button"
								class="plain flex:1 min-width:0 justify-content:start text-align:left"
								class:selected={active}
								aria-pressed={active}
								title={active
									? `${project.root_label} is the active project`
									: `make ${project.root_label} the active project`}
								onclick={() => app.intents.project_activate({ root: project.root })}
							>
								<Icon data={icon_project} />
								<span class="flex:1 min-width:0 ml_xs">
									<span class="block ellipsis">{project.name}</span>
									<small class="block ellipsis font_family_mono" class:text_50={!active}>
										{project.root_label}
									</small>
									<small class="block" class:text_50={!active}>{KIND_LABELS[project.kind]}</small>
									{#if project.fallback}
										<small class="block" class:text_50={!active}>
											{format_project_fallback(project.fallback, app.home_dir)}
										</small>
									{/if}
									{#if project.watch_status === 'degraded'}
										<small class="block" class:text_50={!active}>{PROJECT_DEGRADED_NOTICE}</small>
									{/if}
								</span>
							</button>
							<button
								type="button"
								class="sized_sm plain"
								title="close project"
								aria-label="close {project.root_label}"
								onclick={() => void handle_close(project.root)}
							>
								<Icon data={icon_delete} />
							</button>
						</div>
						{#if project.kind === 'registry'}
							<ProjectRegistryEntries
								{project}
								ontoggle={(dir) => void toggle_focus(project, dir)}
							/>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>
