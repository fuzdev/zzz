<script module lang="ts">
	import { untrack } from 'svelte';

	import type { EditorTab } from './editor_tab.svelte.ts';
	import type { Frontend } from './frontend.svelte.ts';

	/**
	 * Hands the focus back when the tab stops comparing — by the diff's close,
	 * the palette, a settled conflict — to whichever of the view's panes shows
	 * then (its `focus_key`), as a mode switch does. Only from the view or
	 * from nowhere: the diff about to unmount, the editor hidden under it, or
	 * `<body>`, where a closing palette leaves it when its opener is gone —
	 * a focus elsewhere stays. Call it in a file view's init.
	 *
	 * @param app - the frontend, whose `ui.pending_element_to_focus_key` a pane's `focus_key` takes
	 * @param tab - the view's tab, read as it changes
	 * @param get_root - the view's element, read when the compare stops
	 */
	export const return_focus_on_compare_stop = (
		app: Frontend,
		tab: () => EditorTab,
		get_root: () => HTMLElement | undefined
	): void => {
		let was_comparing = untrack(() => tab().comparing);
		// before the DOM updates, while the diff still holds the focus it's about to drop
		$effect.pre(() => {
			const t = tab();
			const comparing = t.comparing;
			if (comparing === was_comparing) return;
			was_comparing = comparing;
			if (comparing) return;
			untrack(() => {
				if (t.group !== app.editor.active_group || t.group.selected_tab !== t) return;
				const focused = document.activeElement;
				if (focused && focused !== document.body && !get_root()?.contains(focused)) return;
				app.ui.pending_element_to_focus_key = t.id;
			});
		});
	};
</script>

<script lang="ts">
	import CodeDiff from '@fuzdev/fuz_code/CodeDiff.svelte';
	import { icon_close } from '@fuzdev/fuz_ui/icons.ts';
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { frontend_context } from './frontend.svelte.ts';
	import type { DiskfileEditorState } from './diskfile_editor_state.svelte.ts';
	import type { HistoryEntry } from './diskfile_history.svelte.ts';
	import { lang_for_path } from './path_lang.ts';
	import { DISKFILE_COMPARE_FOLD_MAX_LENGTH } from './diskfile_compare.ts';
	import { format_time } from './time_helpers.ts';
	import Icon from './Icon.svelte';

	let {
		editor_state,
		tab,
		focus_key,
		pending_element_to_focus_key = $bindable(),
		attrs
	}: {
		/** The file compared — the tab's `compare_base_content` to its `current_content`. */
		editor_state: DiskfileEditorState;
		/** The tab comparing it (`EditorTab.compare_base`). */
		tab: EditorTab;
		/** Focuses the base picker when `pending_element_to_focus_key` equals it, then clears that. */
		focus_key?: string | number | null | undefined;
		pending_element_to_focus_key?: string | number | null | undefined;
		attrs?: SvelteHTMLElements['div'] | undefined;
	} = $props();

	const app = frontend_context.get();

	let base_select: HTMLSelectElement | undefined = $state.raw();

	/** Moves focus to the base picker — where a settled conflict leaves the user while comparing. */
	export const focus = (): void => {
		base_select?.focus();
	};

	const path = $derived(editor_state.path);
	const lang = $derived(lang_for_path(path));
	const base_raw = $derived(tab.compare_base_content ?? '');
	const content = $derived(editor_state.current_content);
	// the editor reads CRLF and CR as LF, so a base with them would show every line changed
	// against an edit: the diff compares it as LF, as the textarea does, and a note says why
	const cr_converted = $derived(base_raw.includes('\r') && !content.includes('\r'));
	const base_content = $derived(cr_converted ? base_raw.replace(/\r\n?/g, '\n') : base_raw);
	// the disk's line endings are what a save changes - a base's alone are only compared
	const save_converts = $derived(
		cr_converted && (editor_state.original_content?.includes('\r') ?? false)
	);
	const selected_base = $derived(tab.compare_base_entry?.id ?? 'disk');
	const split = $derived(app.workspace.diff_split);
	// a large file's unchanged regions are left out, not folded, and its lines aren't
	// highlighted, which halves the HTML a rewrite makes (see the constant)
	const large = $derived(
		Math.max(base_content.length, content.length) > DISKFILE_COMPARE_FOLD_MAX_LENGTH
	);

	const to_entry_label = (entry: HistoryEntry): string => {
		// the length tells apart entries made the same second, as the history list shows it
		const time = `${format_time(new Date(entry.created))}, ${entry.content.length} chars`;
		if (entry.id === editor_state.unsaved_edit_entry_id) return `${time} — unsaved`;
		if (entry.is_discarded_edit) return `${time} — discarded`;
		if (entry.is_disk_change) return `${time} — from disk`;
		return time;
	};
</script>

<div {...attrs} class="column {attrs?.class ?? ''}">
	<div class="row_wrap gap_xs px_md py_xs">
		<label class="row gap_xs mb_0">
			<small class="white-space:nowrap">changes from</small>
			<select
				bind:this={base_select}
				{@attach focus_key == null
					? null
					: (el) => {
							if (focus_key === pending_element_to_focus_key) {
								pending_element_to_focus_key = null;
								el.focus();
							}
						}}
				class="sized_sm width:auto mb_0"
				value={selected_base}
				onchange={(event) => {
					const { value } = event.currentTarget;
					// an entry gone from the history since the options rendered falls back to the disk
					const entry = editor_state.content_history.find((e) => e.id === value);
					app.intents.file_compare_set({
						tab: tab.address,
						group: tab.group.id,
						base: entry?.id ?? 'disk'
					});
				}}
			>
				<option value="disk">
					{editor_state.diskfile.deleted_on_disk
						? 'the last version seen on disk'
						: 'the version on disk'}
				</option>
				{#each editor_state.content_history as entry (entry.id)}
					<option value={entry.id}>{to_entry_label(entry)}</option>
				{/each}
			</select>
			<small class="white-space:nowrap">to the version you're editing</small>
		</label>
		<div class="flex:1"></div>
		<button
			type="button"
			class="plain sized_sm selectable"
			class:selected={!split}
			aria-pressed={!split}
			title="show the changes in one column"
			onclick={() => app.intents.diff_split_toggle({ split: false })}
		>
			unified
		</button>
		<button
			type="button"
			class="plain sized_sm selectable"
			class:selected={split}
			aria-pressed={split}
			title="show the two versions side by side"
			onclick={() => app.intents.diff_split_toggle({ split: true })}
		>
			split
		</button>
		<button
			type="button"
			class="plain sized_sm"
			title="stop comparing, back to the editor"
			onclick={() => {
				// the view's shown pane takes the focus (`return_focus_on_compare_stop`)
				app.intents.file_compare_set({ tab: tab.address, group: tab.group.id, base: null });
			}}
		>
			<Icon data={icon_close} /> <span class="ml_xs">close</span>
		</button>
	</div>
	<div class="flex:1 min-height:0 overflow:auto px_md pb_md">
		{#if cr_converted}
			<p class="color_c_60 font_size_sm">
				{save_converts
					? "compared as LF — saving converts this file's CRLF or CR line endings to LF"
					: "this version's CRLF or CR line endings are compared as LF"}
			</p>
		{/if}
		{#if base_raw === content}
			<p class="color_c_60">no changes — the two versions are the same</p>
		{:else if base_content === content}
			<p class="color_c_60">only the line endings differ</p>
		{:else}
			{#if large}
				<p class="color_c_60 font_size_sm">
					a file this large shows only its changes and the lines around them, unhighlighted
				</p>
			{/if}
			<!-- markdown is prose, whose long lines read better wrapped -->
			<CodeDiff
				a={base_content}
				b={content}
				lang={large ? null : lang}
				{split}
				wrap={lang === 'md'}
				elide={large ? 'omit' : 'details'}
				nomargin
			/>
		{/if}
	</div>
</div>
