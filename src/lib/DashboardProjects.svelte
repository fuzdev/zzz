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
	import { icon_add, icon_delete, icon_directory, icon_project } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from './Icon.svelte';
	import ProjectRegistryEntries from './ProjectRegistryEntries.svelte';
	import PageFooter from './PageFooter.svelte';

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

<div class="projects_page p_xl">
	<header class="mb_xl">
		<h1><Icon data={icon_project} /> Projects</h1>
		<p class="text_50">
			Open a file or directory to open its project — and a file in a tab: a trusted
			<code>repos.toml</code> found above it, else its git repo, else the directory. A path below
			the registry's folder in none of its repos opens as its git repo or directory instead, as does
			one under a registry in a checkout that can't be used — each says why. The repo holding the
			path is focused — its files are indexed and watched. A registry's own folder indexes only its
			loose files and its focused repos; focus or unfocus its other repos here or from the file
			tree.
		</p>
	</header>

	<!-- open a project -->
	<section class="mb_xl">
		<h2 class="mt_0"><Icon data={icon_add} /> Open a File or Folder</h2>
		<form
			class="row gap_sm"
			onsubmit={(e) => {
				e.preventDefault();
				void handle_open();
			}}
		>
			<input
				type="text"
				bind:value={new_path}
				placeholder="~/dev/project or /home/you/dev/project"
				class="flex:1"
				disabled={opening}
			/>
			<button type="submit" disabled={opening || !new_path.trim()}>
				{opening ? 'opening...' : 'open'}
			</button>
		</form>
		{#if error_message}
			<p class="color_c_60 mt_sm">{error_message}</p>
		{:else if app.projects.open_notice}
			{@const { message, error } = app.projects.open_notice}
			<p class="mt_sm" class:color_c_60={error} class:text_50={!error}>{message}</p>
		{/if}
	</section>

	<!-- list open projects -->
	<section>
		<h2 class="mt_0"><Icon data={icon_directory} /> Open Projects</h2>
		{#if app.projects.items.by_id.size === 0}
			<p class="text_50">
				No projects open. Use the form above or run <code>zzz &lt;path&gt;</code> to open one.
			</p>
		{:else}
			<ul class="unstyled">
				{#each app.projects.items.values as project (project.id)}
					{@const active = project.id === app.projects.active_id}
					<li class="p_sm">
						<div class="row gap_sm">
							<button
								type="button"
								class="flex:1 text-align:left gap_sm"
								class:selected={active}
								aria-pressed={active}
								onclick={() => app.intents.project_activate({ root: project.root })}
							>
								<Icon data={icon_project} />
								<span class="flex:1">
									<strong>{project.name}</strong>
									<span class="font_size_sm font_family_mono ml_sm" class:text_50={!active}>
										{project.root_label}
									</span>
									<small class="ml_sm" class:text_50={!active}>{KIND_LABELS[project.kind]}</small>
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
								class="icon-button sized_sm plain"
								title="close project"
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
	</section>
</div>

<PageFooter />
