<script lang="ts">
	import { tick } from 'svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import EditorTabListitem from './EditorTabListitem.svelte';
	import { Reorderable } from './reorderable.svelte.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import type { EditorGroup } from './editor_group.svelte.ts';
	import { to_keyed_move } from './list_helpers.ts';
	import { to_editor_tab_view } from './editor_tab_views.ts';
	import DashboardHome from './DashboardHome.svelte';

	/*

	An editor group: its strip of tabs, the selected tab's actions and view, or with no tab, home.

	*/

	const {
		group
	}: {
		group: EditorGroup;
	} = $props();

	const app = frontend_context.get();

	const tabs_reorderable = new Reorderable({ item_class: null }); // remove the normal reorderable item styling

	const selected_tab = $derived(group.selected_tab);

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

<div class="flex:1 column overflow:hidden height:100%">
	<!-- the header: the tabs, scrolling and shrinking first, then the selected tab's actions, which
	sit at the top, not stretched to the tabs' height -->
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
						<EditorTabListitem {tab} onselect={select_tab} onclose={close_tab} onopen={pin_tab} />
					</div>
				</li>
			{/each}
		</menu>
		{#if selected_tab}
			{@const { Actions } = to_editor_tab_view(selected_tab.address)}
			{#if Actions}
				<Actions tab={selected_tab} address={selected_tab.address} />
			{/if}
		{/if}
	</div>

	<!-- editor content area: the space under the tabs, so a view's `height:100%` fits it and
	     the column never overflows - else `scrollIntoView` and focus scroll the tabs away -->
	<div class="flex:1 min-height:0">
		{#if selected_tab}
			{@const { View } = to_editor_tab_view(selected_tab.address)}
			<View tab={selected_tab} address={selected_tab.address} />
		{:else}
			<div class="height:100% overflow:auto">
				<DashboardHome />
			</div>
		{/if}
	</div>
</div>
