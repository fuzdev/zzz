<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SvelteHTMLElements } from 'svelte/elements';
	import type { SvgData } from '@fuzdev/fuz_ui/svg.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { icon_clear, icon_restore } from '@fuzdev/fuz_ui/icons.ts';

	import SwapButton from '@fuzdev/fuz_ui/SwapButton.svelte';

	let {
		value = $bindable(),
		restore_icon = icon_restore,
		clear_icon = icon_clear,
		...rest
	}: Omit<SvelteHTMLElements['button'], 'onchange'> & {
		value: string;
		restore_icon?: Snippet | string | SvgData | undefined;
		clear_icon?: Snippet | string | SvgData | undefined;
	} = $props();

	let cleared_value = $state.raw('');

	const has_value = $derived(!!value);

	const disabled = $derived(!value && !cleared_value);

	const clear = (): void => {
		cleared_value = value;
		value = '';
	};
	const restore = (): void => {
		const restored = cleared_value;
		cleared_value = '';
		value = restored;
	};
</script>

<!-- an icon-only button: each form's `title` names it and is its tooltip -->
<SwapButton
	{...rest}
	swapped={!has_value}
	onclick={clear}
	title="clear"
	swapped_attrs={{ onclick: restore, title: 'restore' }}
	swapped_children={restore_content}
	class={['plain', rest.class]}
	{disabled}
>
	{@render render_icon(clear_icon)}
</SwapButton>

{#snippet render_icon(value: Snippet | string | SvgData)}
	{#if typeof value === 'string'}
		{value}
	{:else if typeof value === 'function'}
		{@render value()}
	{:else}
		<Icon data={value} />
	{/if}
{/snippet}
{#snippet restore_content()}{@render render_icon(restore_icon)}{/snippet}
