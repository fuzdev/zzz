<script lang="ts">
	import { resolve } from '$app/paths';
	import { swallow, is_editable } from '@fuzdev/fuz_util/dom.ts';
	import { random_item } from '@fuzdev/fuz_util/random.ts';
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';
	import { icon_double_chevron_left, icon_double_chevron_right } from '@fuzdev/fuz_ui/icons.ts';
	import { onMount, tick } from 'svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import DiskfileExplorer from './DiskfileExplorer.svelte';
	import { DISKFILE_DETAILS_DRAWER_ID } from './DiskfileDetailsDrawer.svelte';
	import Icon from './Icon.svelte';
	import EditorTabListitem from './EditorTabListitem.svelte';
	import { Reorderable } from './reorderable.svelte.ts';
	import DiskfilePickerDialog from './DiskfilePickerDialog.svelte';
	import ErrorMessage from './ErrorMessage.svelte';
	import { prompt_create_diskfile } from './diskfile_helpers.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { to_keyed_move } from './list_helpers.ts';
	import { to_file_tab_address } from './tab_address.ts';
	import { to_editor_tab_view } from './editor_tab_views.ts';
	import { is_fuz_terminal_key_target } from './fuz_terminal/fuz_terminal_key_target.ts';

	const app = frontend_context.get();
	const { diskfiles, capabilities } = app;
	const { editor } = diskfiles;

	const tabs_reorderable = new Reorderable({ item_class: null }); // remove the normal reorderable item styling

	const group = $derived(editor.active_group);
	const selected_tab = $derived(group.selected_tab);
	const selected_diskfile = $derived(selected_tab?.diskfile);

	let show_diskfile_picker = $state.raw(false);

	const details_title = $derived(
		app.workspace.show_diskfile_details ? 'hide the file details' : 'show the file details'
	);

	onMount(() => {
		void capabilities.init_backend_check();
	});

	/**
	 * Asks `tab`'s editor to take the focus once it mounts, dropping the ask
	 * after this update if nothing took it — a view with no editor (audio, a
	 * transcript, a cell-less tab) would leave it pending, to pull the focus
	 * in later when the tab, keeping its id, previews another file.
	 */
	const focus_tab_editor = (tab: EditorTab): void => {
		app.ui.pending_element_to_focus_key = tab.id;
		void tick().then(() => {
			if (app.ui.pending_element_to_focus_key === tab.id)
				app.ui.pending_element_to_focus_key = null;
		});
	};

	/**
	 * Closes a tab — or asks first, for a file with a draft, and the close
	 * dialog handles focus — then focuses the newly selected tab's editor, since
	 * the removed tab (and its close button) would otherwise drop focus to `body`.
	 */
	const close_tab = (tab: EditorTab): void => {
		const result = app.intents.tab_close({ tab: tab.address, group: group.id }).result;
		if (result !== 'closed') return; // asking first, or gone
		const selected = group.selected_tab;
		if (selected) focus_tab_editor(selected);
	};

	/**
	 * Selects a tab and focuses its editor, as VS Code does — the editor
	 * restores the tab's caret and selection, which a browser paints only in
	 * a focused field.
	 */
	const select_tab = (tab: EditorTab): void => {
		app.intents.tab_select({ tab: tab.address, group: group.id });
		focus_tab_editor(tab);
	};

	/** Pins a preview tab (its double-click), the focus back in its editor. */
	const pin_tab = (tab: EditorTab): void => {
		app.intents.tab_pin({ tab: tab.address, group: group.id });
		focus_tab_editor(tab);
	};

	/**
	 * Moves the tab dragged from `from_index` to `to_index`, as the
	 * `tab_move` intent wants it: by address, in front of the tab that follows
	 * it there (or to the end).
	 */
	const move_tab = (from_index: number, to_index: number): void => {
		const move = to_keyed_move(group.ordered_tabs, from_index, to_index);
		if (move) {
			app.intents.tab_move({
				tab: move.key.address,
				before: move.before?.address ?? null,
				group: group.id
			});
		}
	};
</script>

<svelte:window
	onkeydown={(e) => {
		// a key a terminal took, or one whose target is a terminal taking keys, is the terminal's
		if (e.defaultPrevented || is_editable(e.target) || is_fuz_terminal_key_target(e.target)) {
			return;
		}

		// ctrl+q: close tab
		if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'q') {
			swallow(e);
			const selected_tab = group.selected_tab;
			if (selected_tab) {
				close_tab(selected_tab);
			}
		}

		// ctrl+shift+Q: reopen last closed tab
		if (e.ctrlKey && e.shiftKey && e.key === 'Q') {
			swallow(e);
			app.intents.tab_reopen_closed({ group: group.id });
		}
	}}
/>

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

		<div class="flex:1 column overflow:hidden height:100%">
			<!-- the header: the tabs, scrolling and shrinking first, then the details toggle, which sits
			at the top, not stretched to the tabs' height -->
			<div class="flex">
				<menu
					class="unstyled flex flex:1 min-width:0 overflow-x:auto scrollbar-width:thin"
					{@attach tabs_reorderable.list({
						onreorder: move_tab
					})}
				>
					{#each group.ordered_tabs as tab, index (tab.id)}
						<li class="flex py_xs3 px_xs4">
							<div class="flex" {@attach tabs_reorderable.item({ index })}>
								<EditorTabListitem
									{tab}
									onselect={select_tab}
									onclose={close_tab}
									onopen={pin_tab}
								/>
							</div>
						</li>
					{/each}
				</menu>
				{#if selected_diskfile}
					<button
						type="button"
						class="icon-button plain border-radius:0 align-self:flex-start"
						aria-label={details_title}
						title={details_title}
						aria-expanded={app.workspace.show_diskfile_details}
						aria-controls={DISKFILE_DETAILS_DRAWER_ID}
						onclick={() => app.intents.diskfile_details_toggle()}
					>
						<Icon
							data={app.workspace.show_diskfile_details
								? icon_double_chevron_right
								: icon_double_chevron_left}
						/>
					</button>
				{/if}
			</div>

			<!-- editor content area: the space under the tabs, so a view's `height:100%` fits it and
			     the column never overflows - else `scrollIntoView` and focus scroll the tabs away -->
			<div class="flex:1 min-height:0">
				{#if selected_tab}
					{@const { View } = to_editor_tab_view(selected_tab.address)}
					<View tab={selected_tab} address={selected_tab.address} />
				{:else if diskfiles.index.size > 0}
					<div class="box height:100%">
						<p>
							<button
								type="button"
								class="inline"
								onclick={() => {
									show_diskfile_picker = true;
								}}
							>
								select
							</button>
							a file from the list or
							<button
								type="button"
								class="inline palette_f"
								onclick={() => {
									const record = random_item(app.diskfiles.on_disk);
									app.intents.tab_open({ tab: to_file_tab_address(record.id) });
								}}
							>
								go fish
							</button> to view and edit its content
						</p>
					</div>
				{:else}
					<div class="box height:100%">
						<p>
							no files yet,
							{#if diskfiles.new_files_dir}
								<button
									type="button"
									class="inline palette_d"
									onclick={() => prompt_create_diskfile(diskfiles, 'file')}
								>
									create a new file
								</button>?
							{:else}
								<a href={resolve('/projects')}>open a project</a> to create one
							{/if}
						</p>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>

<DiskfilePickerDialog
	bind:show={show_diskfile_picker}
	onpick={(path) => {
		if (!path) return false;
		app.intents.tab_open({ tab: to_file_tab_address(path) });
		return true;
	}}
/>
