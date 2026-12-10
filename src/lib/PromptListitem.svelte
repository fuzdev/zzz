<script lang="ts">
	import NavLink from './NavLink.svelte';
	import { to_tab_href } from './location.ts';
	import { icon_prompt } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import PromptContextmenu from './PromptContextmenu.svelte';
	import type { Prompt } from './prompt.svelte.ts';
	import { create_view_link_onclick } from './nav.ts';

	const {
		prompt,
		selected
	}: {
		prompt: Prompt;
		selected?: boolean | undefined;
	} = $props();
</script>

<PromptContextmenu {prompt}>
	<NavLink
		href={to_tab_href(prompt.app, { kind: 'view', view: 'prompts', id: prompt.id })}
		{selected}
		onclick={create_view_link_onclick(prompt.app, 'prompts', prompt.id)}
		class="justify-content:space-between"
		style="min-height: 0;"
	>
		<div class="ellipsis">
			<Icon data={icon_prompt} class="mr_xs2" />
			<span>{prompt.name}</span>
		</div>
		{#if prompt.parts.length}<small>{prompt.parts.length}</small>{/if}
	</NavLink>
</PromptContextmenu>
