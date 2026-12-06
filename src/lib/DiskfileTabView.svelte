<script lang="ts">
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';
	import { onMount, untrack } from 'svelte';

	import type { FileTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import DiskfileView from './DiskfileView.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import { to_file_tab_address } from './tab_address.ts';
	import ErrorMessage from './ErrorMessage.svelte';
	import {
		ERROR_PATH_NOT_ALLOWED,
		to_diskfile_absence_text,
		to_home_path
	} from './diskfile_helpers.ts';

	/*

	A file tab's body (`EDITOR_TAB_VIEWS.file`): the file's view, or a note when the backend has no
	filesystem, or when there's no file here — why, as the daemon's read says (`check_absent`), with
	an offer to open the file's project when it's outside the open ones.
	The view is given the tab, whose view state (the markdown mode, the compare, the caret and scroll)
	it reads and keeps.

	*/

	const { tab, address }: { tab: EditorTab; address: FileTabAddress } = $props();

	const app = frontend_context.get();
	const { diskfiles, capabilities } = app;

	const diskfile = $derived(diskfiles.peek(address.path));
	const absence = $derived(diskfile ? undefined : diskfiles.absent.get(address.path));
	const absence_text = $derived(absence && to_diskfile_absence_text(absence));
	// outside the open projects: opening the project holding it may bring it in
	const can_open = $derived(
		absence?.kind === 'refused' && absence.reason === ERROR_PATH_NOT_ALLOWED
	);

	onMount(() => {
		void capabilities.init_backend_check();
	});

	// no file here: ask the daemon why, once the filesystem is there to ask — again whenever
	// what it said is forgotten
	$effect(() => {
		if (diskfile || absence || capabilities.filesystem_available !== true) return;
		const { path } = address;
		untrack(() => void diskfiles.check_absent(path));
	});

	let opening = $state(false);
	let open_error: string | null = $state(null);

	/** Opens the project holding the file — `zzz <path>`, which opens the file too. */
	const open_project = async (): Promise<void> => {
		opening = true;
		open_error = null;
		const result = await app.intents.path_open({ path: address.path });
		opening = false;
		if (!result.ok) {
			open_error = `can't open its project: ${result.error.message}`;
		} else if (!result.value.file) {
			// open, but its index doesn't hold the file: ask again, which says so
			diskfiles.absent.delete(address.path);
		}
	};
</script>

{#if capabilities.filesystem_available === false}
	<div class="box height:100% width:100%">
		<div class="width_atmost_sm">
			<ErrorMessage>
				<p>
					Filesystem is not available. File management requires a backend connection with filesystem
					access.
				</p>
				<p class="mt_md">
					<button
						type="button"
						disabled={capabilities.backend.status === 'pending'}
						onclick={() => capabilities.check_backend()}
					>
						retry connection
					</button>
				</p>
			</ErrorMessage>
		</div>
	</div>
{:else if capabilities.filesystem_available === null ||
	capabilities.filesystem_available === undefined
}
	<div class="box height:100% width:100%">
		<p>loading filesystem <PendingAnimation inline /></p>
	</div>
{:else if diskfile}
	<DiskfileView
		{diskfile}
		{tab}
		onmodified={(path) => app.editor.handle_modified(to_file_tab_address(path))}
	/>
{:else}
	<div class="box height:100% width:100%">
		<div class="width_atmost_sm">
			<p><code>{to_home_path(address.path, app.home_dir)}</code></p>
			{#if absence_text}
				<p>{absence_text.message}</p>
				{#if can_open}
					<p>
						<button type="button" disabled={opening} onclick={() => void open_project()}>
							open its project
						</button>
					</p>
					{#if open_error !== null}
						<ErrorMessage><p>{open_error}</p></ErrorMessage>
					{/if}
				{/if}
			{:else}
				<p>looking for the file <PendingAnimation inline /></p>
			{/if}
		</div>
	</div>
{/if}
