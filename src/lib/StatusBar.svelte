<script lang="ts">
	import PopoverButton from '@fuzdev/fuz_ui/PopoverButton.svelte';
	import {
		icon_arrow_left,
		icon_arrow_right,
		icon_close,
		icon_desk,
		icon_terminal
	} from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import { to_view_href } from './location.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import ProjectList from './ProjectList.svelte';
	import RecorderIndicator from './RecorderIndicator.svelte';
	import StatusBarGit from './StatusBarGit.svelte';
	import StatusBarConnection from './StatusBarConnection.svelte';
	import { to_keymap_title_suffix } from './keymap.ts';
	import { create_view_link_onclick } from './nav.ts';
	import { select_project_repo } from './repo_status_poll.svelte.ts';
	import type { DiskfilePath } from './diskfile_types.ts';

	/*

	The status bar, the frame's bottom row (`Dashboard` places it): the sidebar's toggle, the project
	switcher, the active project's git status, running jobs, the recorder while the microphone is
	live, the connection, the panel's toggle with its running terminals (the project's,
	`Terminals.listed`), and the auxbar's toggle.

	*/

	const app = frontend_context.get();

	const active = $derived(app.projects.active);
	const repo = $derived(active && select_project_repo(active));
	const jobs_running = $derived(app.jobs.unfinished.length);
	const url_notice = $derived(app.projects.url_notice);

	/** Opens the project the URL named, switching to it — a refusal replaces the notice. */
	const reopen = async (path: DiskfilePath, label: string): Promise<void> => {
		const result = await app.intents.path_open({ path });
		app.projects.url_notice = result.ok
			? null
			: { message: `can't open ${label}: ${result.error.message}`, reopen: null };
	};
	const terminals_running = $derived(
		app.terminals.listed.filter((terminal) => terminal.running).length
	);

	const sidebar_title = $derived(
		(app.workspace.panes.sidebar.show ? 'hide the sidebar' : 'show the sidebar') +
			to_keymap_title_suffix('sidebar_toggle')
	);
	const panel_title = $derived(
		(app.workspace.panes.panel.show ? 'hide the panel' : 'show the panel') +
			(terminals_running === 0
				? ''
				: ` — ${terminals_running} ${terminals_running === 1 ? 'terminal' : 'terminals'} running`) +
			to_keymap_title_suffix('panel_toggle')
	);
	const auxbar_title = $derived(
		(app.workspace.panes.auxbar.show ? 'hide the auxbar' : 'show the auxbar') +
			to_keymap_title_suffix('auxbar_toggle')
	);
</script>

<footer class="status-bar" aria-label="status bar">
	<button
		type="button"
		class="status-bar-item status-bar-fixed plain selectable"
		aria-label={sidebar_title}
		title={sidebar_title}
		aria-pressed={app.workspace.panes.sidebar.show}
		onclick={() => app.intents.sidebar_toggle()}
	>
		<Icon data={app.workspace.panes.sidebar.show ? icon_arrow_left : icon_arrow_right} />
	</button>
	<PopoverButton
		position="top"
		align="start"
		popover_container_attrs={{ class: 'min-width:0 display:flex' }}
		class="status-bar-item plain"
		title={active ? `${active.root_label} — switch projects` : 'open a project'}
	>
		<span class="ellipsis">{active?.name ?? 'no project'}</span>
		<span aria-hidden="true">▾</span>
		{#snippet popover_content(popover)}
			<div class="status-bar-popover p_sm shade_00 shadow_bottom_md border_radius_xs">
				<ProjectList onpick={() => popover.hide()} />
			</div>
		{/snippet}
	</PopoverButton>
	{#if url_notice}
		<span class="status-bar-item" class:color_c_60={!url_notice.reopen}>
			<!-- keyed, so an offer turning into a refusal inserts the alert fresh -->
			{#key !!url_notice.reopen}
				<span
					class="ellipsis"
					role={url_notice.reopen ? 'status' : 'alert'}
					title={url_notice.message}
				>
					{url_notice.message}
				</span>
			{/key}
			{#if url_notice.reopen}
				{@const { path, label } = url_notice.reopen}
				<button
					type="button"
					class="plain"
					aria-label="reopen {label}"
					title="reopen {label}"
					onclick={() => void reopen(path, label)}
				>
					reopen
				</button>
			{/if}
			<button
				type="button"
				class="plain"
				aria-label="dismiss the URL's project notice"
				title="dismiss the URL's project notice"
				onclick={() => (app.projects.url_notice = null)}
			>
				<Icon data={icon_close} />
			</button>
		</span>
	{/if}
	{#if active && repo}
		<!-- a new poll for each repo shown -->
		{#key `${active.root} ${repo.key}`}
			<StatusBarGit root={active.root} {repo} />
		{/key}
	{/if}
	<div class="flex:1"></div>
	{#if jobs_running > 0}
		<a
			class="status-bar-item"
			href={to_view_href(app, 'jobs')}
			title="the jobs page"
			onclick={create_view_link_onclick(app, 'jobs')}
		>
			{jobs_running}
			{jobs_running === 1 ? 'job' : 'jobs'}
		</a>
	{/if}
	<RecorderIndicator recorder={app.recorder} />
	<StatusBarConnection />
	<button
		type="button"
		class="status-bar-item status-bar-fixed plain selectable"
		aria-label={panel_title}
		title={panel_title}
		aria-pressed={app.workspace.panes.panel.show}
		onclick={() => app.intents.panel_toggle()}
	>
		<Icon data={icon_terminal} />
		{#if terminals_running > 0}{terminals_running}{/if}
	</button>
	<button
		type="button"
		class="status-bar-item status-bar-fixed plain selectable"
		aria-label={auxbar_title}
		title={auxbar_title}
		aria-pressed={app.workspace.panes.auxbar.show}
		onclick={() => app.intents.auxbar_toggle()}
	>
		<Icon data={icon_desk} />
	</button>
</footer>

<style>
	.status-bar {
		display: flex;
		align-items: center;
		gap: var(--space_xs);
		min-width: 0;
		padding: 0 var(--space_xs);
		font-size: var(--font_size_sm);
		background: var(--shade_10);
		border-top: var(--border_width) solid var(--border_color);
	}
	/* the bar's items: compact, one line, shrinking before they wrap */
	.status-bar :global(.status-bar-item) {
		display: inline-flex;
		align-items: center;
		gap: var(--space_xs);
		min-width: 0;
		min-height: 0;
		height: auto;
		padding: var(--space_xs3) var(--space_xs);
		font-size: inherit;
		white-space: nowrap;
	}
	/* `selectable` draws a border on its own, which `plain` doesn't hide; only a pressed toggle shows one */
	.status-bar :global(.status-bar-item.selectable:not([aria-pressed='true'])) {
		border-color: transparent;
	}
	/* the toggles keep their size, so a narrow window shrinks the items between them instead */
	.status-bar :global(.status-bar-fixed) {
		flex-shrink: 0;
		min-width: auto;
	}
	.status-bar-popover {
		min-width: 240px;
		max-width: min(480px, 90vw);
		max-height: 60vh;
		overflow: auto;
		border: var(--border_width) solid var(--border_color);
	}
</style>
