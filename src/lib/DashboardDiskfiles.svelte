<script lang="ts">
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';
	import { onMount } from 'svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import DiskfileExplorer from './DiskfileExplorer.svelte';
	import EditorGroupView from './EditorGroupView.svelte';
	import ErrorMessage from './ErrorMessage.svelte';

	const app = frontend_context.get();
	const { diskfiles, capabilities } = app;
	const { editor } = diskfiles;

	onMount(() => {
		void capabilities.init_backend_check();
	});
</script>

<div class="height:100% flex">
	{#if capabilities.filesystem_available === false}
		<div class="box height:100% width:100%">
			<div class="width_atmost_sm">
				<ErrorMessage>
					<p>
						Filesystem is not available. File management requires a backend connection with
						filesystem access.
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
		<div class="box height:100% width:100% flex align-items:center justify-content:center">
			<div class="text-align:center">
				<p class="mt_md">loading filesystem <PendingAnimation inline /></p>
			</div>
		</div>
	{:else}
		<div class="height:100% overflow:hidden width_atmost_sm">
			<DiskfileExplorer />
		</div>

		<EditorGroupView group={editor.active_group} />
	{/if}
</div>
