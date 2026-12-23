<!--
@component

Text that turns into an input on a click, Enter, Space, or F2. Enter, F2, or leaving the input keeps
the new text, trimmed. Escape drops it, as does leaving it blank. Text left as it was sets nothing,
so a `value` set meanwhile stays.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { swallow } from '@fuzdev/fuz_util/dom.ts';
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { is_key_composing } from './keymap.ts';

	// TODO either refactor to support Textarea or make that a separate EditableTextarea

	// TODO maybe rewrite with contenteditable, be less opinionated

	let {
		value = $bindable(),
		attrs,
		span_attrs,
		input_attrs
	}: {
		value: string;
		// TODO maybe support `onsave`, but `bind:` now supports this easily enough
		// onsave: (value: string) => void;
		attrs?: SvelteHTMLElements['span'];
		span_attrs?: SvelteHTMLElements['span'];
		input_attrs?: SvelteHTMLElements['input'];
	} = $props();

	let is_editing = $state.raw(false);
	let edited_value = $state.raw('');
	// What `edited_value` started as, so `commit` can tell whether it changed.
	let initial_value = '';
	let input_el: HTMLInputElement | undefined = $state.raw();
	let span_el: HTMLSpanElement | undefined = $state.raw();

	/**
	 * Ends the edit, keeping the trimmed text unless it's blank or unchanged. Does nothing with no
	 * edit under way.
	 */
	const commit = (): void => {
		if (!is_editing) return;
		is_editing = false;
		if (edited_value === initial_value) return;
		const trimmed = edited_value.trim(); // TODO parse with an optional schema
		if (trimmed && trimmed !== initial_value) value = trimmed;
	};

	export const save = async (): Promise<void> => {
		commit();
		await finalize_editing();
	};

	export const cancel = async (): Promise<void> => {
		is_editing = false;
		edited_value = '';
		await finalize_editing();
	};

	export const edit = async (): Promise<void> => {
		is_editing = true;
		initial_value = value;
		edited_value = value;
		await tick().then(() => input_el?.select());
	};

	const finalize_editing = () => tick().then(() => span_el?.focus());

	// TODO maybe export the classes as module-scoped constants?
</script>

{#if is_editing}
	<input
		type="text"
		{...attrs}
		{...input_attrs}
		bind:this={input_el}
		bind:value={edited_value}
		onblur={() => {
			commit();
			// once the focus has moved, take it back only if nothing has it, as when the window lost it
			setTimeout(() => {
				const { activeElement } = document;
				if (!activeElement || activeElement === document.body) span_el?.focus();
			});
		}}
		onkeydown={async (event) => {
			if (is_key_composing(event)) return;
			const { key } = event;
			if (key === 'Enter' || key === 'F2') {
				swallow(event);
				await save();
			} else if (key === 'Escape') {
				swallow(event);
				await cancel();
			}
		}}
	/>
{:else}
	<!-- using a fake button for styling reasons, should appear like normal content -->
	<span
		role="button"
		tabindex="0"
		aria-label="click to edit"
		{...attrs}
		{...span_attrs}
		bind:this={span_el}
		onclick={edit}
		onkeydown={async (event) => {
			const { key } = event;
			if (key === 'Enter' || key === ' ' || key === 'F2') {
				swallow(event);
				await edit();
			}
		}}
	>
		<span class="ellipsis">
			{value}
		</span>
	</span>
{/if}

<style>
	input {
		flex: 1;
		padding: 0 var(--space_xs);
		margin: 0;
	}
	span[role='button'] {
		display: inline-flex;
		align-items: center;
		height: var(--input_height);
		border-radius: var(--border_radius_xs);
		cursor: text;
		flex: 1;
		padding: 0 var(--space_xs);
		overflow: hidden; /* for ellipsis, is there another way to force it to shrink to obscure content? */
	}
	span[role='button']:hover {
		background-color: var(--shade_20);
	}
</style>
