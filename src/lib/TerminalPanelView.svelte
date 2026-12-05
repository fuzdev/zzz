<script lang="ts">
	import TerminalContextmenu from './TerminalContextmenu.svelte';
	import TerminalView from './TerminalView.svelte';
	import type { Terminal } from './terminal.svelte.ts';
	import type { TerminalPasteOutcome } from './terminal_paste.ts';

	/*

	One terminal in the panel: its last error over its view, inside its contextmenu (copy,
	paste). A restart remounts the view, a fresh emulator for the new process.

	*/

	const {
		terminal
	}: {
		terminal: Terminal;
	} = $props();

	let view: TerminalView | undefined = $state.raw();
	let text_getter: (() => string) | null = $state.raw(null);
	let paster: ((text: Promise<string>) => Promise<TerminalPasteOutcome>) | null = $state.raw(null);

	const accepts_input = $derived(terminal.status === 'running' || terminal.status === 'starting');

	/** Move focus to the terminal. */
	export const focus = (): void => view?.focus();
</script>

<TerminalContextmenu
	get_terminal_text={text_getter}
	paste={accepts_input ? paster : null}
	display_command={terminal.display_command}
>
	<div class="terminal-panel-view">
		{#if terminal.error_message}
			<p class="error-message" role="alert"><small>{terminal.error_message}</small></p>
		{/if}
		<div class="terminal-panel-view-screen">
			{#key terminal.run}
				<TerminalView
					bind:this={view}
					{terminal}
					get_text={(fn) => (text_getter = fn)}
					get_paste={(fn) => (paster = fn)}
				/>
			{/key}
		</div>
	</div>
</TerminalContextmenu>

<style>
	.terminal-panel-view {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.error-message {
		margin: 0;
		padding: var(--space_xs3) var(--space_xs);
		color: var(--palette_c_60);
	}
	/* a definite box for the view, which fills it */
	.terminal-panel-view-screen {
		flex: 1;
		min-height: 0;
	}
</style>
