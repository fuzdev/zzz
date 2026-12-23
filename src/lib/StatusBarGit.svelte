<!--
@component

The status bar's git item: the branch and state of the active project's repo, a checkout's or a
registry's focused entry (`select_project_repo`). It polls that repo alone, while shown and the
browser tab is visible. A click reads it again.
-->
<script lang="ts">
	import { untrack } from 'svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import type { DiskfileDirectoryPath } from './diskfile_types.ts';
	import {
		format_status_bar_git,
		RepoStatusPoll,
		to_project_repo_status,
		type ProjectRepo
	} from './repo_status_poll.svelte.ts';

	const {
		root,
		repo
	}: {
		/** A registry's or checkout's root; never changes for one instance. */
		root: DiskfileDirectoryPath;
		/** The repo shown; its key never changes for one instance. */
		repo: ProjectRepo;
	} = $props();

	const app = frontend_context.get();

	const poll = new RepoStatusPoll({
		root: untrack(() => root),
		key: untrack(() => repo.key) ?? undefined,
		fetch_status: (input) => app.api.project_status(input)
	});

	let visibility: DocumentVisibilityState = $state.raw('visible');

	// polled only while shown: mounted, and the tab visible
	$effect(() => {
		if (visibility !== 'visible') return;
		// untracked: a poll's call writes the actions state this would read
		untrack(() => poll.start());
		return () => poll.stop();
	});

	const status = $derived(to_project_repo_status(repo, poll.statuses));
	const label = $derived(status && format_status_bar_git(status));
	const title = $derived.by(() => {
		if (poll.error) return `git status failed: ${poll.error}`;
		if (!status || !label) return null;
		let text = `${status.key}: ${label.head}`;
		if (label.summary) text += ` — ${label.summary}`;
		if (status.error) text += ` — ${status.error}`;
		return `${text} (click to read it again)`;
	});
</script>

<svelte:document bind:visibilityState={visibility} />

{#if label && title}
	<button
		type="button"
		class="status-bar-item plain"
		class:color_c_60={status?.state === 'failed'}
		{title}
		aria-busy={status?.probing}
		onclick={() => poll.refresh()}
	>
		<span aria-hidden="true">⎇</span>
		<span class="ellipsis">{label.head}</span>
		{#if label.summary}
			<span class="ellipsis text_50">{label.summary}</span>
		{/if}
	</button>
{:else if poll.error}
	<span class="status-bar-item color_c_60" title={title ?? undefined}>⎇ ?</span>
{/if}
