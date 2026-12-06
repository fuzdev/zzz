<script lang="ts">
	import { frontend_context } from './frontend.svelte.ts';
	import EditorTabListitem from './EditorTabListitem.svelte';
	import { Reorderable } from './reorderable.svelte.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { EDITOR_GROUP_ID_ATTRIBUTE, type EditorGroup } from './editor_group.svelte.ts';
	import { to_keyed_move } from './list_helpers.ts';
	import { to_editor_tab_view } from './editor_tab_views.ts';
	import DashboardHome from './DashboardHome.svelte';

	/*

	An editor group: its strip of tabs, the selected tab's actions and view, or with no tab, home.
	A pointer or the focus coming into the group makes it the active one; a tab dragged from
	another group drops onto the strip, in front of the tab it's dropped on (or after, past
	that tab's middle), or onto the view, at the end.

	*/

	const {
		group,
		show_active = false
	}: {
		group: EditorGroup;
		/** Whether to mark the group when it's the active one — with more than one shown. */
		show_active?: boolean;
	} = $props();

	const app = frontend_context.get();

	const tabs_reorderable = new Reorderable({ item_class: null }); // remove the normal reorderable item styling

	const selected_tab = $derived(group.selected_tab);

	/**
	 * The tabs whose bodies stay mounted while hidden — terminals'
	 * (`keep_mounted`) — in the order they opened, not the strip's: stacked,
	 * their order doesn't show, and a reorder mustn't move their DOM (and focus).
	 */
	const kept_tabs = $derived(
		group.items.values.filter((tab) => to_editor_tab_view(tab.address).keep_mounted)
	);

	/**
	 * Asks `tab`'s editor to take the focus once it mounts — dropped after
	 * this update if nothing took it (`Ui.request_element_focus`): a view with
	 * no editor (audio, a transcript, a cell-less tab) would leave it pending,
	 * to pull the focus in later when the tab, keeping its id, previews
	 * another file.
	 */
	const focus_tab_editor = (tab: EditorTab): void => {
		app.ui.request_element_focus(tab.id);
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

	const active = $derived(app.editor.active_group === group);

	/** Makes the group the active one, if it isn't — a pointer or the focus came in. */
	const activate = (): void => {
		if (!active) app.intents.group_focus({ group: group.id });
	};

	/** The tab dragged from another group while it's over this one, for its drop. */
	const incoming = $derived.by(() => {
		const tab = app.editor.dragged_tab;
		// a tab closed mid-drag gets no `dragend` its group hears, so a stale one is ignored
		return tab && tab.group !== group && tab.group.items.by_id.get(tab.id) === tab ? tab : null;
	});
	let drop_over = $state.raw(false);

	/** The tab of the strip item an event is in, by its `data-tab-index`. */
	const to_event_tab = (e: Event): { tab: EditorTab; element: Element } | null => {
		const element = e.target instanceof Element ? e.target.closest('[data-tab-index]') : null;
		if (!element) return null;
		const tab = group.ordered_tabs[Number(element.getAttribute('data-tab-index'))];
		return tab ? { tab, element } : null;
	};

	const ondragstart = (e: DragEvent): void => {
		const found = to_event_tab(e);
		if (found) app.editor.dragged_tab = found.tab;
	};

	const ondragend = (): void => {
		app.editor.dragged_tab = null;
	};

	const ondragover = (e: DragEvent): void => {
		if (!incoming) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		drop_over = true;
	};

	const ondragleave = (e: DragEvent): void => {
		const related = e.relatedTarget;
		if (!(related instanceof Node) || !(e.currentTarget as Element).contains(related)) {
			drop_over = false;
		}
	};

	/**
	 * Takes the tab dragged from another group: in front of the strip's tab
	 * it's dropped on, or the one after for a drop past its middle, else at
	 * the end — `tab_move` to this group, which becomes the active one.
	 */
	const ondrop = (e: DragEvent): void => {
		drop_over = false;
		const tab = incoming;
		if (!tab) return;
		e.preventDefault();
		app.editor.dragged_tab = null;
		let before: EditorTab | null = null;
		const found = to_event_tab(e);
		if (found) {
			const rect = found.element.getBoundingClientRect();
			const past_middle = e.clientX > rect.left + rect.width / 2;
			const tabs = group.ordered_tabs;
			before = past_middle ? (tabs[tabs.indexOf(found.tab) + 1] ?? null) : found.tab;
		}
		const { moved } = app.intents.tab_move({
			tab: tab.address,
			group: tab.group.id,
			to_group: group.id,
			before: before?.address ?? null
		});
		const selected = group.selected_tab;
		if (moved && selected) focus_tab_editor(selected);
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

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="editor-group flex:1 column overflow:hidden height:100%"
	class:active={show_active && active}
	class:drop-over={drop_over && incoming}
	{...{ [EDITOR_GROUP_ID_ATTRIBUTE]: group.id }}
	onpointerdowncapture={activate}
	onfocusin={activate}
	ondragstartcapture={ondragstart}
	ondragendcapture={ondragend}
	{ondragover}
	{ondragleave}
	{ondrop}
>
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
				<li class="flex py_xs3 px_xs4" data-tab-index={index}>
					<div class="flex" {@attach tabs_reorderable.item({ index })}>
						<EditorTabListitem {tab} onselect={select_tab} onclose={close_tab} onpin={pin_tab} />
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
	<div class="editor-group-body flex:1 min-height:0">
		{#if selected_tab}
			{@const { View, keep_mounted } = to_editor_tab_view(selected_tab.address)}
			{#if !keep_mounted}
				<View tab={selected_tab} address={selected_tab.address} />
			{/if}
		{:else}
			<div class="height:100% overflow:auto">
				<DashboardHome />
			</div>
		{/if}
		<!-- each over the body, only the selected one visible, as the panel stacks its terminals -->
		{#each kept_tabs as tab (tab.id)}
			{@const { View } = to_editor_tab_view(tab.address)}
			<div
				class="editor-group-kept"
				class:shown={tab === selected_tab}
				inert={tab !== selected_tab}
			>
				<View {tab} address={tab.address} />
			</div>
		{/each}
	</div>
</div>

<style>
	.editor-group-body {
		position: relative;
	}
	.editor-group-kept {
		position: absolute;
		inset: 0;
		visibility: hidden;
	}
	/* `inherit`, not `visible`: a visible child would show through a hidden ancestor */
	.editor-group-kept.shown {
		visibility: inherit;
	}
	/* the active group, with more than one shown, and a group a tab from another can drop on */
	.editor-group.active {
		box-shadow: inset 0 var(--border_width_2) 0 var(--color_a_50);
	}
	.editor-group.drop-over {
		box-shadow: inset 0 0 0 var(--border_width_2) var(--color_a_50);
	}
</style>
