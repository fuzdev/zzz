<script lang="ts">
	import { flushSync, untrack } from 'svelte';
	import type { SvelteHTMLElements } from 'svelte/elements';

	import type { DiskfileEditorState } from './diskfile_editor_state.svelte.ts';
	import { to_conflict_focus_key } from './diskfile_save.ts';

	import SwapButton from '@fuzdev/fuz_ui/SwapButton.svelte';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';

	const {
		editor_state,
		onresolve,
		tab,
		attrs
	}: {
		editor_state: DiskfileEditorState;
		/**
		 * The tab the file shows in, when the host shows the diff
		 * (`DiskfileCompareView`) while the tab compares — comparing the two
		 * versions is offered only with one.
		 */
		tab?: EditorTab | undefined;
		/**
		 * Called after the user overwrites or keeps the disk version (ending a
		 * compare that has nothing left to show), e.g. to refocus the editor —
		 * not after an overwrite that leaves the conflict standing (refused, or
		 * failed): the notice takes the focus back then (its button, disabled
		 * while the save waited, lost it), unless the user moved it elsewhere
		 * meanwhile. While a compare stays, the host focuses it, not the hidden
		 * editor.
		 */
		onresolve?: (() => void) | undefined;
		attrs?: SvelteHTMLElements['div'] | undefined;
	} = $props();

	const app = frontend_context.get();

	let notice_el: HTMLDivElement | undefined = $state.raw();

	// a blocked save of the tab's file (`file_save`) asks for the notice by the tab's key
	$effect(() => {
		if (!tab || !notice_el) return;
		if (app.ui.pending_element_to_focus_key !== to_conflict_focus_key(tab.id)) return;
		untrack(() => {
			app.ui.pending_element_to_focus_key = null;
		});
		notice_el.focus();
	});

	// what the user has besides the disk: their draft, or an older version they picked
	const yours = $derived(
		editor_state.selected_history_entry_id !== null &&
			editor_state.selected_history_entry_id === editor_state.unsaved_edit_entry_id
			? 'your draft'
			: 'your version'
	);

	/**
	 * The conflict is settled: a compare left with nothing to show — the disk
	 * against itself, now that the editor holds it — ends, and the editor shows
	 * again before `onresolve` focuses it. A compare from a history entry stays,
	 * still showing what changed since.
	 */
	const resolve = (): void => {
		if (tab?.comparing && tab.compare_base_content === editor_state.current_content) {
			app.intents.file_compare_set({ tab: tab.address, group: tab.group.id, base: null });
			flushSync();
		}
		onresolve?.();
	};

	/**
	 * Moves focus to the notice, so a blocked save (Ctrl+S) points at it and
	 * screen readers read it again. Returns whether a notice is shown.
	 */
	export const focus = (): boolean => {
		if (!notice_el) return false;
		notice_el.focus();
		return true;
	};
</script>

<!-- the file changed on disk under the user's edit: saving waits for an explicit choice -->
{#if editor_state.has_conflict}
	<div {...attrs} role="alert" tabindex="-1" bind:this={notice_el}>
		<small class="color_c_60">
			{#if editor_state.showing_disk}
				showing the file on disk, read-only — {yours} is kept as it is, and saving stays paused
			{:else}
				changed on disk since you edited it — saving is paused so that change isn't overwritten;
				both versions are in the history
			{/if}
		</small>
		<div class="flex gap_xs mt_xs">
			<!-- a file deleted on disk has no disk version to show, and the diff covers the editor -->
			{#if !editor_state.diskfile.deleted_on_disk && !tab?.comparing}
				<!-- sized to its wider label, so toggling doesn't shift the buttons after it -->
				<SwapButton
					swapped={editor_state.showing_disk}
					onclick={() => editor_state.set_showing_disk(!editor_state.showing_disk)}
					swapped_children="show {yours}"
					class="sized_sm"
					disabled={editor_state.saving || editor_state.save_pending}
					title={editor_state.showing_disk
						? `show ${yours} again, editable`
						: `show the file on disk, read-only — ${yours} stays as it is`}
				>
					show disk version
				</SwapButton>
			{/if}
			<!-- a toggle that stays put, so the focus does too -->
			{#if tab && !editor_state.diskfile.deleted_on_disk}
				<button
					type="button"
					class="sized_sm"
					class:selected={tab.comparing}
					aria-pressed={tab.comparing}
					title={tab.comparing
						? 'stop comparing, back to the editor'
						: `show the changes from the file on disk to ${yours}`}
					onclick={() =>
						app.intents.file_compare_set({
							tab: tab.address,
							group: tab.group.id,
							base: tab.comparing ? null : 'disk'
						})}
				>
					compare
				</button>
			{/if}
			<button
				type="button"
				class="sized_sm"
				disabled={editor_state.saving || editor_state.save_pending || editor_state.dormant}
				title={editor_state.has_unsaved_edits
					? 'show your draft and save it over the file on disk'
					: `save ${editor_state.showing_disk ? 'your version' : 'the version shown'} over the file on disk`}
				onclick={async (event) => {
					const button = event.currentTarget;
					// the draft, even if the editor shows an older entry or the disk (it's shown first)
					const saved = await editor_state.save_draft({ overwrite: true });
					if (saved || !editor_state.has_conflict) {
						resolve();
						return;
					}
					// refused — say a newer version landed — and the notice stays, with the
					// choice still to make. The button was disabled while the save waited,
					// which drops its focus to `<body>` in browsers: take it back to the
					// notice, unless the user has moved on
					const focused = document.activeElement;
					if (focused === button || focused === document.body || focused === null) focus();
				}}
			>
				{editor_state.has_unsaved_edits
					? 'overwrite with your draft'
					: editor_state.showing_disk
						? 'overwrite with your version'
						: 'overwrite with this version'}
			</button>
			<button
				type="button"
				class="sized_sm"
				title="keep the file on disk, setting your edit aside in the history"
				onclick={() => {
					editor_state.discard_draft();
					resolve();
				}}
			>
				keep the disk version
			</button>
		</div>
	</div>
{/if}
