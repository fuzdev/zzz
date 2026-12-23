<!--
@component

Asks about a file's draft when the last tab showing the file closes (`EditorArea.request_close_tab`):
save, don't save, or cancel. For a file whose project is closed, keeping the draft takes the place
of saving. It goes away on its own when the draft does, saved or discarded elsewhere.
-->
<script lang="ts">
	import Dialog from '@fuzdev/fuz_ui/Dialog.svelte';
	import DialogContent from '@fuzdev/fuz_ui/DialogContent.svelte';
	import { untrack } from 'svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import type { EditorGroup, EditorTabCloseRequest } from './editor_group.svelte.ts';

	const app = frontend_context.get();
	const { diskfiles } = app;
	const { editor } = app;

	const request = $derived(editor.pending_close_request);
	const tab = $derived(request?.tab);
	const diskfile = $derived(tab?.diskfile);
	const editor_state = $derived(diskfile ? diskfiles.find_editor_state(diskfile.path) : undefined);

	// keyed to the request, not the tab: a reused preview tab can ask about another file
	let failure = $state.raw<{ request: EditorTabCloseRequest; message: string } | null>(null);
	const failure_message = $derived(failure?.request === request ? failure?.message : undefined);

	/** Focuses the editor of `group`'s selected tab — after a close, the next one. */
	const focus_selected_editor = (group: EditorGroup): void => {
		const selected = group.selected_tab;
		if (selected) app.ui.pending_element_to_focus_key = selected.id;
	};

	// set when a choice handles focus itself, so the lapse handling below stays out
	let handled = false;

	// the tab asked about, for `cancel`: the focus the close returns can activate another group,
	// and `tab` is the active group's
	let asked_tab: EditorTab | undefined;

	// each answer is the `tab_close_resolve` intent; the dialog keeps only the focus and the failure
	const save = async (): Promise<void> => {
		if (!tab || !request) return;
		const asked_request = request;
		const { address, group } = tab;
		failure = null;
		handled = true;
		const result = await app.intents.tab_close_resolve({
			tab: address,
			group: group.id,
			choice: 'save'
		});
		if (!result.ok) {
			handled = false;
			failure = { request: asked_request, message: result.error.message };
			return;
		}
		if (result.value.result === 'closed') focus_selected_editor(group);
	};

	const dont_save = (): void => {
		if (!tab) return;
		const { address, group } = tab;
		handled = true;
		void app.intents.tab_close_resolve({ tab: address, group: group.id, choice: 'discard' });
		focus_selected_editor(group);
	};

	// a dormant file can't be saved — closing keeps its draft for when its project is open again
	const keep_draft = (): void => {
		if (!tab) return;
		const { address, group } = tab;
		handled = true;
		void app.intents.tab_close_resolve({ tab: address, group: group.id, choice: 'keep' });
		focus_selected_editor(group);
	};

	// the dialog's `onclose`. The cancel button calls `dialog.close()`, not this: that close returns
	// the focus, and an unmount alone doesn't
	const cancel = (): void => {
		failure = null;
		handled = true;
		if (!asked_tab) return;
		void app.intents.tab_close_resolve({
			tab: asked_tab.address,
			group: asked_tab.group.id,
			choice: 'cancel'
		});
	};

	// the question lapsed (its draft went away elsewhere) with the tab still
	// open and shown — focus its editor rather than leaving focus on `<body>`;
	// an unshown tab's editor isn't mounted, so a pending key would steal focus later
	$effect(() => {
		const asked = tab;
		asked_tab = asked;
		if (!asked) return;
		handled = false;
		return () => {
			if (handled) return;
			untrack(() => {
				const { group } = asked;
				if (group.items.by_id.has(asked.id) && group.selected_tab_id === asked.id) {
					app.ui.pending_element_to_focus_key = asked.id;
					// a project switch hid the question, not a lapse: the tab's editor isn't shown, so
					// don't leave the key to take focus later (read after the flush, which a teardown can't)
					queueMicrotask(() => {
						if (group !== editor.active_group && app.ui.pending_element_to_focus_key === asked.id) {
							app.ui.pending_element_to_focus_key = null;
						}
					});
				}
			});
		};
	});
</script>

{#if tab && diskfile && editor_state}
	<!-- keyed so each question opens its own dialog: the focus that one's close returns can activate a
	 group with another question -->
	{#key tab}
		<Dialog onclose={cancel}>
			{#snippet children(dialog)}
				<DialogContent>
					<h2 class="mt_0">save changes to {diskfile.path_label}?</h2>
					<p>
						{#if editor_state.dormant}
							It has unsaved edits, and its project isn't open, so it can't be saved now. Keeping
							the draft closes the tab and keeps the edits for when the project is open again; not
							saving discards them.
						{:else if diskfile.deleted_on_disk}
							It has unsaved edits and was deleted on disk. Saving recreates it; not saving discards
							the edits and forgets the file.
						{:else if diskfile.uncovered}
							It has unsaved edits and isn't indexed by an open project. Not saving discards the
							edits and forgets the file.
						{:else}
							It has unsaved edits. Not saving keeps them in the file's history as a discarded edit.
						{/if}
					</p>
					{#if failure_message !== undefined}
						<p class="color_c_60" role="alert">{failure_message}</p>
					{/if}
					<div class="flex gap_sm flex-wrap:wrap">
						{#if editor_state.dormant}
							<button type="button" class="palette_f" onclick={keep_draft}>keep draft</button>
						{:else}
							<button
								type="button"
								class="palette_f"
								disabled={editor_state.saving || editor_state.save_pending}
								onclick={() => void save()}
							>
								save
							</button>
						{/if}
						<button type="button" onclick={dont_save}>don't save</button>
						<button type="button" onclick={() => dialog.close()}>cancel</button>
					</div>
				</DialogContent>
			{/snippet}
		</Dialog>
	{/key}
{/if}
