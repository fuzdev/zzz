<script lang="ts">
	import { tick, untrack } from 'svelte';

	import type { TerminalTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import { frontend_context } from './frontend.svelte.ts';
	import TerminalBodyView from './TerminalBodyView.svelte';

	/*

	A terminal tab's body (`EDITOR_TAB_VIEWS.terminal`): the terminal, its one view while the tab
	is open, or word that it isn't running here. Kept mounted while another tab of its group is
	selected (`keep_mounted`), so a tab switch replays nothing — but not while its group isn't
	shown (another project's workspace, a page outside the workbench): showing it again replays
	the terminal's buffered output, as a move between the panel and a tab does. Takes the focus a tab
	selection asks for (`Ui.request_element_focus`, by the tab's id).

	*/

	const { tab, address }: { tab: EditorTab; address: TerminalTabAddress } = $props();

	const app = frontend_context.get();

	const terminal = $derived(app.terminals.items.get(address.id));

	let body: TerminalBodyView | undefined = $state.raw();

	$effect(() => {
		if (app.ui.pending_element_to_focus_key !== tab.id || !body) return;
		untrack(() => {
			app.ui.pending_element_to_focus_key = null;
		});
		// once the shown tab's `inert` lifts
		void tick().then(() => body?.focus());
	});
</script>

{#if terminal}
	<TerminalBodyView bind:this={body} {terminal} place="editor" />
{:else}
	<div class="box height:100%">
		<p>this terminal isn’t running here</p>
	</div>
{/if}
