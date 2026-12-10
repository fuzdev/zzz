<script lang="ts">
	import { swallow } from '@fuzdev/fuz_util/dom.ts';

	import { icon_double_chevron_right, icon_remove } from '@fuzdev/fuz_ui/icons.ts';
	import ContextmenuBase from '@fuzdev/fuz_ui/Contextmenu.svelte';
	import ContextmenuEntry from '@fuzdev/fuz_ui/ContextmenuEntry.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import { to_editor_tab_kind } from './editor_tab_kinds.ts';
	import { to_editor_tab_view } from './editor_tab_views.ts';

	/*

	A tab in a group's strip — how it reads and its context menu are its kind's
	(`EDITOR_TAB_KINDS`, `EDITOR_TAB_VIEWS`), with every kind's group entries, splitting right,
	inside it (listed first).

	*/

	const {
		tab,
		onselect,
		onclose,
		onpin
	}: {
		tab: EditorTab;
		onselect: (tab: EditorTab) => void;
		onclose: (tab: EditorTab) => void;
		onpin: (tab: EditorTab) => void;
	} = $props();

	const app = frontend_context.get();

	const presentation = $derived(to_editor_tab_kind(tab.address).present(app, tab.address));
	const { Contextmenu } = $derived(to_editor_tab_view(tab.address));
	const label = $derived(presentation.label);
</script>

<Contextmenu {tab} address={tab.address}>
	<ContextmenuBase entries={group_entries}>
		<div
			class="editor-tab-container"
			class:selected={tab.is_selected}
			class:preview={tab.is_preview}
		>
			<div
				role="button"
				tabindex="0"
				class="editor-tab-button border-radius:0 plain px_sm py_xs"
				class:selected={tab.is_selected}
				class:preview={tab.is_preview}
				class:struck={presentation.struck}
				title={presentation.title}
				onclick={(e) => {
					swallow(e);
					// If it's a preview tab and it's double-clicked, promote it to permanent
					if (tab.is_preview && e.detail === 2) {
						onpin(tab);
					} else {
						onselect(tab);
					}
				}}
				onkeydown={(e) => {
					// leave keys on the nested close button alone — swallowing would cancel its click
					if (e.target !== e.currentTarget) return;
					if (e.key === 'Enter' || e.key === ' ') {
						swallow(e);
						onselect(tab);
					}
				}}
				aria-label={presentation.status ? `Tab ${label} (${presentation.status})` : `Tab ${label}`}
				aria-pressed={tab.is_selected}
			>
				<!-- only the label truncates, so the markers after it always show -->
				<div class="row font-weight:400 flex:1 min-width:0">
					<small class="ml_xs ellipsis">{label}</small>
					{#each presentation.markers as marker, i (i)}
						<small class="ml_xs {marker.class ?? ''}" aria-hidden="true">{marker.text}</small>
					{/each}
				</div>
				<button
					type="button"
					class="tab-close-button plain icon-button sized_sm border_radius_md ml_sm"
					onclick={(e) => {
						swallow(e);
						onclose(tab);
					}}
					title="close tab"
					aria-label={`close tab ${label}`}
				>
					<Icon data={icon_remove} />
				</button>
			</div>
		</div>
	</ContextmenuBase>
</Contextmenu>

{#snippet group_entries()}
	<ContextmenuEntry
		icon={icon_double_chevron_right}
		run={() => {
			app.intents.group_split({ group: tab.group.id, tab: tab.address });
		}}
	>
		<span>split right</span>
	</ContextmenuEntry>
{/snippet}

<style>
	.editor-tab-container {
		display: flex;
		align-items: center;
		min-width: 10rem;
		max-width: 30rem;
	}

	.editor-tab-button {
		--tab_hover_shadow: var(--shadow_inset_bottom_xs)
			color-mix(
				in hsl,
				var(--shadow_color, var(--shadow_color_umbra)) var(--shadow_alpha, var(--shadow_alpha_30)),
				transparent
			);
		--tab_active_shadow: var(--shadow_inset_top_xs)
			color-mix(
				in hsl,
				var(--shadow_color, var(--shadow_color_umbra)) var(--shadow_alpha, var(--shadow_alpha_30)),
				transparent
			);
		--tab_preview_shadow: var(--shadow_bottom_sm)
			color-mix(
				in hsl,
				var(--shadow_color, var(--shadow_color_umbra)) var(--shadow_alpha, var(--shadow_alpha_40)),
				transparent
			);
		--tab_selected_shadow: var(--shadow_inset_top_sm)
			color-mix(
				in hsl,
				var(--shadow_color, var(--shadow_color_umbra)) var(--shadow_alpha, var(--shadow_alpha_40)),
				transparent
			);
		--tab_selected_preview_shadow: var(--shadow_inset_top_xs)
			color-mix(
				in hsl,
				var(--shadow_color, var(--shadow_color_umbra)) var(--shadow_alpha, var(--shadow_alpha_30)),
				transparent
			);
		flex: 1;
		display: flex;
		align-items: center;
		white-space: nowrap;
		overflow: hidden;
		width: 100%;
		cursor: pointer;
	}

	.editor-tab-button:hover {
		box-shadow: var(--tab_hover_shadow);
	}

	.editor-tab-button:active {
		box-shadow: var(--tab_active_shadow);
	}

	.editor-tab-button.selected {
		box-shadow: var(--tab_selected_shadow);
	}

	.editor-tab-button.struck small:first-child {
		text-decoration: line-through;
	}

	.editor-tab-button.preview {
		font-style: italic;
		box-shadow: var(--tab_preview_shadow);
	}
	.editor-tab-button.preview:hover {
		box-shadow: var(--tab_preview_shadow), var(--tab_hover_shadow);
	}
	.editor-tab-button.preview:active {
		box-shadow: var(--tab_preview_shadow), var(--tab_active_shadow);
	}
	.editor-tab-button.preview.selected {
		box-shadow: var(--tab_preview_shadow), var(--tab_selected_preview_shadow);
	}
</style>
