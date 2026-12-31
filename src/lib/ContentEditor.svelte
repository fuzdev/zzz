<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';
	import type { Snippet } from 'svelte';
	import CopyToClipboard from '@fuzdev/fuz_ui/CopyToClipboard.svelte';
	import PasteFromClipboard from '@fuzdev/fuz_ui/PasteFromClipboard.svelte';

	import { estimate_token_count, format_placeholder } from './helpers.ts';
	import { SAVE_SHORTCUT_ATTRIBUTE, handle_save_shortcut_keydown } from './save_shortcut.ts';
	import ContentStats from './ContentStats.svelte';
	import ClearRestoreButton from './ClearRestoreButton.svelte';
	import { icon_paste } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';

	let {
		content = $bindable(),
		token_count: token_count_prop,
		placeholder = format_placeholder(),
		readonly = false,
		show_stats = false,
		show_actions = false,
		textarea_height,
		focus_key,
		pending_element_to_focus_key = $bindable(),
		attrs, // TODO probably extend base props with SvelteHTMLElements['textarea'] and delete this
		after,
		children,
		onsave
	}: {
		content: string; // TODO maybe rename to value? rethink `ContentEditor` in general when we switch to CodeMirror
		/** The count that `show_stats` shows, estimated from the content by default. */
		token_count?: number | undefined;
		placeholder?: string | null | undefined;
		readonly?: boolean | undefined;
		show_stats?: boolean | undefined;
		/** Shows the copy, paste, and clear buttons. Ignored when `readonly`. */
		show_actions?: boolean | undefined;
		textarea_height?: string | undefined;
		// TODO @many think about how these two could be refactored, like a single class instance
		/** Focuses the textarea when `pending_element_to_focus_key` equals it, then clears that. */
		focus_key?: string | number | null | undefined;
		pending_element_to_focus_key?: string | number | null | undefined;
		attrs?: SvelteHTMLElements['textarea'] | undefined;
		after?: Snippet | undefined;
		children?: Snippet | undefined;
		/**
		 * Called with the content on Ctrl+S / Cmd+S while the textarea has focus.
		 * Without it the key goes to the page, whose `file_save` saves the selected
		 * tab's file, if any.
		 */
		onsave?: ((value: string) => void) | undefined;
	} = $props();

	let textarea_el: HTMLTextAreaElement | undefined = $state.raw();

	const token_count = $derived(token_count_prop ?? estimate_token_count(content));

	export const focus = (): void => {
		textarea_el?.focus();
	};

	const handle_save_shortcut = (event: KeyboardEvent): void => {
		handle_save_shortcut_keydown(event, onsave && (() => onsave(content)));
	};
</script>

<div class="column width:100% flex:1">
	<div class="flex flex:1 gap_xs2 width:100%">
		<textarea
			{...attrs}
			class={['plain mb_0 width:100% flex:1', attrs?.class]}
			bind:this={textarea_el}
			bind:value={content}
			{placeholder}
			{readonly}
			{...{ [SAVE_SHORTCUT_ATTRIBUTE]: onsave ? '' : undefined }}
			onkeydown={(event) => {
				attrs?.onkeydown?.(event);
				handle_save_shortcut(event);
			}}
			style="{textarea_height ? `height: ${textarea_height};` : ''} {attrs?.style || ''}"
			{@attach focus_key == null
				? null
				: () => {
						if (focus_key === pending_element_to_focus_key) {
							pending_element_to_focus_key = null;
							focus();
						}
					}}></textarea>
		{@render children?.()}
	</div>

	{#if show_stats}
		<ContentStats {token_count} />
	{/if}

	{@render after?.()}

	{#if show_actions && !readonly}
		<div class="flex mt_xs">
			<CopyToClipboard text={content} class="plain" />
			<PasteFromClipboard
				aria-label="paste"
				onclipboardtext={(value) => {
					const new_content = content + value;
					content = new_content;
					focus();
				}}
				class="plain font_size_lg"
			>
				<!-- TODO should be default -->
				<Icon data={icon_paste} />
			</PasteFromClipboard>
			<ClearRestoreButton
				bind:value={
					() => content,
					(value) => {
						content = value;
						focus();
					}
				}
			/>
		</div>
	{/if}
</div>
