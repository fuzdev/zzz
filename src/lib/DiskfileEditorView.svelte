<script lang="ts">
	import { slide } from 'svelte/transition';
	import { createAttachmentKey } from 'svelte/attachments';

	import { frontend_context } from './frontend.svelte.ts';
	import DiskfileInfo from './DiskfileInfo.svelte';
	import type { Diskfile } from './diskfile.svelte.ts';
	import type { DiskfilePath } from './diskfile_types.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { attach_tab_text_position } from './editor_tab_view_position.svelte.ts';
	import ContentEditor from './ContentEditor.svelte';
	import DiskfileActions from './DiskfileActions.svelte';
	import DiskfileDetailsDrawer from './DiskfileDetailsDrawer.svelte';
	import DiskfileHistoryView from './DiskfileHistoryView.svelte';
	import { format_placeholder } from './helpers.ts';
	import DiskfilePartView from './DiskfilePartView.svelte';
	import DiskfileContextmenu from './DiskfileContextmenu.svelte';
	import DiskfileDormantNotice from './DiskfileDormantNotice.svelte';
	import DiskfileConflictNotice, { save_from_view } from './DiskfileConflictNotice.svelte';
	import DiskfileSaveErrorNotice from './DiskfileSaveErrorNotice.svelte';
	import DiskfileCompareView, { return_focus_on_compare_stop } from './DiskfileCompareView.svelte';
	import TutorialForDiskfiles from './TutorialForDiskfiles.svelte';
	import DiskfileLoadingNotice from './DiskfileLoadingNotice.svelte';
	import { DISKFILE_UNCOVERED_LABEL, to_diskfile_unloaded_message } from './diskfile_helpers.ts';

	const {
		diskfile,
		tab,
		onmodified
	}: {
		diskfile: Diskfile;
		/** The tab showing the file: its compare, caret, and scroll (`EditorTab`). */
		tab: EditorTab;
		onmodified?: (path: DiskfilePath) => void;
	} = $props();

	const app = frontend_context.get();

	/**
	 * Whether the tab is in the active group — whose view alone takes the page's
	 * Ctrl+S (and a markdown view its mode chords), so with groups side by side
	 * the chord acts on the one being worked in.
	 */
	const in_active_group = $derived(tab.group === app.editor.active_group);

	// app-level, so switching tabs or remounting keeps the draft, selection, and save state
	const editor_state = $derived(app.diskfiles.get_editor_state(diskfile));

	// loads the content on view — the editing state then keeps it current
	$effect(() => {
		void app.diskfiles.ensure_content(editor_state.diskfile);
	});

	// Reference to the content editor component
	let content_editor: { focus: () => void } | undefined = $state.raw();
	let conflict_notice: { focus: () => boolean } | undefined = $state.raw();
	let compare_view: { focus: () => void } | undefined = $state.raw();
	let root_el: HTMLElement | undefined = $state.raw();

	return_focus_on_compare_stop(
		app,
		() => tab,
		() => root_el
	);

	// a blocked save points at the conflict notice rather than doing nothing silently
	const save = (): Promise<void> => save_from_view(editor_state, () => conflict_notice);

	// the caret and scroll are the tab's, restored once the content is in the textarea and it's
	// shown - hidden under a compare, it can't scroll
	const textarea_attrs = $derived({
		class: 'height:100% border-radius:0',
		[createAttachmentKey()]: attach_tab_text_position(
			tab,
			() => editor_state.content_loaded && !tab.comparing
		)
	});

	// TODO refactor, try to remove
	$effect(() => {
		if (editor_state.content_was_modified_by_user) {
			onmodified?.(diskfile.path);
		}
	});
</script>

<DiskfileContextmenu path={diskfile.path} {tab}>
	<!-- a stacking context, so the details drawer's z-index (over the editor it slides across) stays
	inside the view, under the status bar's popovers (`StatusBar`) -->
	<div bind:this={root_el} class="flex height:100% isolation:isolate">
		<div class="flex:1 width_atleast_sm height:100% column">
			{#if editor_state.content_loading}
				<DiskfileLoadingNotice
					suffix="read-only until it arrives"
					attrs={{ class: 'px_md py_xs' }}
				/>
			{:else if !editor_state.content_loaded}
				<p class="px_md py_xs color_c_60">
					{to_diskfile_unloaded_message(diskfile)} — read-only, it can't be edited or saved
				</p>
			{:else if editor_state.dormant}
				<DiskfileDormantNotice {diskfile} />
			{:else if diskfile.deleted_on_disk}
				<p class="px_md py_xs color_c_60">
					{#if editor_state.has_unsaved_edits}
						deleted on disk — save to recreate it with your edits, or
						<button
							type="button"
							class="inline sized_sm"
							title="discard the unsaved edits and forget the file once its tab closes"
							onclick={() => editor_state.discard_draft()}
						>
							discard them
						</button>
					{:else}
						deleted on disk — save to recreate it, or close the tab
					{/if}
				</p>
			{:else if diskfile.uncovered}
				<p class="px_md py_xs text_50">
					{DISKFILE_UNCOVERED_LABEL} — saving checks it hasn't changed on disk
				</p>
			{/if}
			<DiskfileConflictNotice
				bind:this={conflict_notice}
				{editor_state}
				onresolve={() => {
					if (tab.comparing) {
						compare_view?.focus();
					} else {
						// the editor, once it shows (`focus_key`) — a compare the settling stopped sets it too
						app.ui.pending_element_to_focus_key = tab.id;
					}
				}}
				{tab}
				attrs={{ class: 'px_md py_xs' }}
			/>
			<DiskfileSaveErrorNotice {editor_state} attrs={{ class: 'px_md py_xs' }} />
			{#if tab.comparing}
				<DiskfileCompareView
					bind:this={compare_view}
					{editor_state}
					{tab}
					focus_key={tab.id}
					bind:pending_element_to_focus_key={app.ui.pending_element_to_focus_key}
					attrs={{ class: 'flex:1 min-height:0' }}
				/>
			{/if}
			<!-- hidden while comparing, not unmounted, so the textarea keeps its undo -->
			<div class="flex:1 column {tab.comparing ? 'display:none' : ''}">
				<ContentEditor
					bind:this={content_editor}
					bind:content={
						() => editor_state.shown_content,
						(content) => (editor_state.current_content = content)
					}
					focus_key={tab.comparing ? null : tab.id}
					bind:pending_element_to_focus_key={app.ui.pending_element_to_focus_key}
					token_count={editor_state.current_token_count}
					placeholder={editor_state.content_loaded
						? format_placeholder(diskfile.path_label)
						: editor_state.content_loading
							? ''
							: '[content not loaded]'}
					readonly={!editor_state.can_edit}
					attrs={textarea_attrs}
					save_shortcut={in_active_group ? 'page' : 'focused'}
					onsave={save}
				/>
			</div>
		</div>

		<DiskfileDetailsDrawer>
			<div class="px_md mb_lg">
				<!-- delete can be the row's first button, and the drawer clips at its left edge -->
				<DiskfileActions
					{diskfile}
					{editor_state}
					readonly={!editor_state.content_loaded}
					delete_position="right"
					{tab}
				/>
			</div>

			<div class="px_md mb_lg">
				<DiskfileInfo {diskfile} {editor_state} />
			</div>

			{#if editor_state.has_history}
				<div transition:slide>
					<DiskfileHistoryView
						{editor_state}
						onselectentry={(entry_id) => {
							editor_state.set_content_from_history(entry_id);
							content_editor?.focus();
						}}
					/>
				</div>
			{/if}

			<DiskfilePartView {diskfile} />

			<div class="px_md">
				<TutorialForDiskfiles />
			</div>
		</DiskfileDetailsDrawer>
	</div>
</DiskfileContextmenu>
