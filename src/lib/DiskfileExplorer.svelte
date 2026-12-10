<script lang="ts">
	import type { Snippet } from 'svelte';
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';
	import PendingButton from '@fuzdev/fuz_ui/PendingButton.svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import { to_view_href } from './location.ts';
	import DiskfileList from './DiskfileList.svelte';
	import DiskfileTree from './DiskfileTree.svelte';
	import {
		icon_chevron_up,
		icon_chevron_down,
		icon_create_directory,
		icon_create_file,
		icon_directory,
		icon_sort,
		icon_project
	} from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { prompt_create_diskfile, to_home_path } from './diskfile_helpers.ts';
	import { create_sidebar_link_onclick } from './nav.ts';
	import type { DiskfileCreateKind, DiskfileTreeDirRow } from './diskfile_tree_state.svelte.ts';
	import { icon_microphone } from './media_icons.ts';

	const {
		empty
	}: {
		empty?: Snippet | undefined;
	} = $props();

	const app = frontend_context.get();
	const { diskfiles, recorder } = app;
	const { explorer } = diskfiles;

	const { zzz_dir } = $derived(app);
	const { new_files_dir } = $derived(diskfiles);
	// a folder's path, as the explorer prints one, ends in `/`
	const new_files_label = $derived(
		new_files_dir && to_home_path(new_files_dir, app.home_dir) + '/'
	);
	const tree_mode = $derived(app.workspace.explorer_mode === 'tree');

	// TODO need awaitable websocket calls?
	const TODO_create_file_pending = false;
	const TODO_create_folder_pending = false;

	// the tree names it inline in the row of the folder new files go in — the
	// project's root, or its last open's focused repo, revealed first; the list
	// (or a folder inside a compact row) asks with a prompt
	const create = (kind: DiskfileCreateKind): void => {
		if (tree_mode && new_files_dir) {
			explorer.tree.reveal(new_files_dir);
			const row = explorer.tree.rows.find(
				(row): row is DiskfileTreeDirRow =>
					(row.kind === 'root' || row.kind === 'dir') && row.path === new_files_dir
			);
			if (row) {
				explorer.tree.start_create(row, kind);
				return;
			}
		}
		void prompt_create_diskfile(diskfiles, kind);
	};
</script>

<div class="height:100% overflow:auto scrollbar-width:thin">
	{#if zzz_dir === undefined}
		<div>&nbsp;</div>
	{:else if zzz_dir === null && app.session_status === 'failure'}
		<div class="row height-input-height px_xs">
			<small class="ellipsis" title={app.session_error}>session failed to load, retrying</small>
		</div>
	{:else if zzz_dir === null}
		<div class="row height-input-height"><PendingAnimation /></div>
	{:else}
		<div class="row height-input-height justify-content:space-between px_xs">
			{#if new_files_dir}
				<small class="ellipsis" title="new files and folders go in the active project's root">
					<Icon data={icon_project} />
					{new_files_label}
				</small>
			{:else}
				<small class="ellipsis">
					<a
						href={to_view_href(app, 'projects')}
						onclick={create_sidebar_link_onclick(app, 'projects')}
					>
						open a project
					</a> to create files
				</small>
			{/if}
			<div class="flex gap_xs2">
				<PendingButton
					pending={TODO_create_file_pending}
					class="plain sized_sm"
					title={new_files_dir
						? `create file in ${new_files_label}`
						: 'open a project to create files'}
					disabled={!new_files_dir}
					onclick={() => create('file')}
				>
					<Icon data={icon_create_file} />
				</PendingButton>
				<PendingButton
					pending={recorder.status === 'starting'}
					class="plain sized_sm"
					title={!new_files_dir
						? 'open a project to record'
						: recorder.active
							? 'a recording is under way'
							: `record audio to a new file in ${new_files_label}`}
					disabled={!new_files_dir || recorder.active}
					onclick={() => {
						// in the click itself: the microphone opens only on a user gesture —
						// a failure shows in the recorder indicator
						if (new_files_dir) recorder.start(new_files_dir).catch(() => undefined);
					}}
				>
					<Icon data={icon_microphone} />
				</PendingButton>
				<PendingButton
					pending={TODO_create_folder_pending}
					class="plain sized_sm"
					title={new_files_dir
						? `create folder in ${new_files_label}`
						: 'open a project to create folders'}
					disabled={!new_files_dir}
					onclick={() => create('folder')}
				>
					<Icon data={icon_create_directory} />
				</PendingButton>
				{#if tree_mode}
					{@const { tree } = explorer}
					{#if tree.has_expanded}
						<button
							type="button"
							class="plain sized_sm"
							aria-label="collapse all folders"
							title="collapse all folders"
							onclick={() => tree.collapse_all()}
						>
							<Icon data={icon_chevron_up} />
						</button>
					{:else}
						<button
							type="button"
							class="plain sized_sm"
							aria-label="expand all folders"
							title="expand all folders"
							disabled={!tree.rows.length}
							onclick={() => tree.expand_all()}
						>
							<Icon data={icon_chevron_down} />
						</button>
					{/if}
				{:else if diskfiles.explorer_listed.length > 1}
					<button
						type="button"
						class="plain sized_sm selectable deselectable"
						class:selected={explorer.show_sort_controls}
						title="toggle sort controls"
						onclick={() => explorer.toggle_sort_controls()}
					>
						<Icon data={icon_sort} />
					</button>
				{/if}
				<button
					type="button"
					class="plain sized_sm selectable"
					aria-label="show files as a tree"
					title="show files as a tree"
					aria-pressed={tree_mode}
					onclick={() => app.intents.explorer_mode_set({ mode: tree_mode ? 'list' : 'tree' })}
				>
					<Icon data={icon_directory} />
				</button>
			</div>
		</div>

		{#if tree_mode}
			<DiskfileTree />
		{:else}
			<DiskfileList
				show_sort_controls={explorer.show_sort_controls}
				no_items={empty ? undefined : '[no files available]'}
			/>
		{/if}

		{#if empty && diskfiles.explorer_listed.length === 0}
			{@render empty()}
		{/if}
	{/if}
</div>
