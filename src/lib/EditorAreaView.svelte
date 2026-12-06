<script lang="ts">
	import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import EditorGroupView from './EditorGroupView.svelte';
	import Splitter from './Splitter.svelte';
	import { EDITOR_GROUP_SIZE_MIN } from './workspace.svelte.ts';

	/*

	The editor area: the shown workspace's groups in a row, each its share of the width
	(`EditorGroup.size`), with a splitter laid over the start of each group after the first —
	so the groups fill the row and a group's pixels are its share of the row's, which is all
	that's measured, and the splitter covers no scrollbar (they're on a group's right). Each
	splitter follows its left group in the DOM, for the keyboard's order. A splitter's drag
	previews the two groups' shares and ends in one `group_resize`.

	*/

	const app = frontend_context.get();

	const groups = $derived(app.workspace.groups);

	/** The row's width in pixels — `0` before layout. */
	let row_width = $state.raw(0);

	/**
	 * A splitter's drag: its left group, by id — a group removed mid-drag
	 * shifts the places — and the share it previews.
	 */
	let preview: { group_id: Uuid; size: number } | null = $state.raw(null);

	/** The share `index`'s group lays out at: a drag's preview, else its own. */
	const to_share = (index: number): number => {
		const group = groups[index]!;
		if (preview) {
			if (preview.group_id === group.id) return preview.size;
			const left = groups[index - 1];
			if (left && preview.group_id === left.id) return left.size + group.size - preview.size;
		}
		return group.size;
	};

	/** The shares together — 1 but for a drift the layout shouldn't show. */
	const total_share = $derived(groups.reduce((sum, group) => sum + group.size, 0) || 1);

	/** `index`'s group's width in pixels. */
	const to_width = (index: number): number => (to_share(index) / total_share) * row_width;

	/** Where the edge left of `index`'s group sits, a fraction of the row. */
	const to_edge = (index: number): number => {
		let share = 0;
		for (let i = 0; i < index; i++) share += to_share(i);
		return share / total_share;
	};
</script>

<div class="editor-area" bind:clientWidth={row_width}>
	{#each groups as group, index (group.id)}
		<div class="editor-area-group" class:after={index > 0} style:flex-grow={to_share(index)}>
			<EditorGroupView {group} show_active={groups.length > 1} />
		</div>
		{@const right = groups[index + 1]}
		{#if right}
			{@const pair = to_width(index) + to_width(index + 1)}
			{@const min = EDITOR_GROUP_SIZE_MIN * row_width}
			<div class="editor-area-splitter" style:left="{to_edge(index + 1) * 100}%">
				<Splitter
					size={Math.round(to_width(index))}
					min={Math.round(min)}
					max={Math.round(Math.max(min, pair - min))}
					initial={pair / 2}
					direction={1}
					label="resize the editor group"
					onpreview={(px) => {
						preview =
							px === null || !row_width
								? null
								: { group_id: group.id, size: (px / row_width) * total_share };
					}}
					onresize={(px) => {
						if (row_width) {
							app.intents.group_resize({ group: group.id, size: (px / row_width) * total_share });
						}
					}}
				/>
			</div>
		{/if}
	{/each}
</div>

<style>
	.editor-area {
		position: relative;
		display: flex;
		height: 100%;
		min-width: 0;
	}
	/* sized by its share alone: a basis of 0, never its content's width */
	.editor-area-group {
		flex-shrink: 1;
		flex-basis: 0;
		min-width: 0;
		display: flex;
	}
	/* a line between groups, the splitter's hover over it */
	.editor-area-group.after {
		border-left: var(--border_width) solid var(--border_color);
	}
	/* over the right group's start, so the groups keep the whole row and the left one its
	scrollbars */
	.editor-area-splitter {
		position: absolute;
		top: 0;
		bottom: 0;
		z-index: 1;
	}
	/* narrower than a pane's, so it leaves the right group's first tab and text their clicks */
	.editor-area-splitter :global(.splitter) {
		width: var(--space_xs3);
	}
</style>
