<!--
@component

A terminal tab's context menu (`EDITOR_TAB_VIEWS.terminal`): the tab's close entry, and the
terminal's own while it exists here. Closing the tab sends the terminal back to the panel.
Removing a running terminal closes it first.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Contextmenu from '@fuzdev/fuz_ui/Contextmenu.svelte';
	import ContextmenuEntry from '@fuzdev/fuz_ui/ContextmenuEntry.svelte';
	import { icon_arrow_right, icon_delete, icon_retry } from '@fuzdev/fuz_ui/icons.ts';

	import type { TerminalTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import EditorTabCloseContextmenu from './EditorTabCloseContextmenu.svelte';

	const {
		tab,
		address,
		children
	}: { tab: EditorTab; address: TerminalTabAddress; children: Snippet } = $props();

	const app = frontend_context.get();

	const terminal = $derived(app.terminals.items.get(address.id));
</script>

<EditorTabCloseContextmenu {tab}>
	{#if terminal}
		<Contextmenu {entries} {children} />
	{:else}
		{@render children()}
	{/if}
</EditorTabCloseContextmenu>

{#snippet entries()}
	{#if terminal}
		<ContextmenuEntry
			icon={icon_arrow_right}
			run={() => {
				app.intents.terminal_move({ id: terminal.id, to: 'panel' });
			}}
		>
			<span>move to the panel</span>
		</ContextmenuEntry>
		<ContextmenuEntry
			icon={icon_retry}
			disabled={terminal.status === 'starting' || terminal.closing}
			run={() => void app.intents.terminal_restart({ id: terminal.id })}
		>
			<span>restart</span>
		</ContextmenuEntry>
		<ContextmenuEntry
			icon={icon_delete}
			disabled={terminal.closing}
			run={() => void app.intents.terminal_remove({ id: terminal.id })}
		>
			<span>{terminal.running ? 'close and remove the terminal' : 'remove the terminal'}</span>
		</ContextmenuEntry>
	{/if}
{/snippet}
