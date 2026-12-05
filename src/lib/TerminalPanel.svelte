<script lang="ts">
	import { tick, untrack } from 'svelte';
	import PopoverButton from '@fuzdev/fuz_app/ui/PopoverButton.svelte';
	import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
	import { icon_add, icon_remove, icon_retry } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import Icon from './Icon.svelte';
	import TerminalPanelView from './TerminalPanelView.svelte';
	import TerminalPresetBar from './TerminalPresetBar.svelte';
	import { to_keymap_title_suffix } from './keymap.ts';
	import { TERMINAL_PANEL_ATTRIBUTE, format_terminal_status } from './terminal_panel.ts';

	/*

	The panel's terminals (`Dashboard` places it in the frame's panel row): the shown one, with
	the list of the window's project's (`Terminals.listed`) beside it, under a toolbar — a new terminal, the presets, a restart of
	the shown one, and the panel's hide.

	Every terminal's view stays mounted, the hidden ones, other projects', and the hidden panel's
	too (`Dashboard` keeps its box sized), so showing one replays nothing: its emulator kept
	parsing.

	The panel answers `Terminals.focus_requests` by focusing the shown terminal. When the panel
	hides with the focus in it, the focus goes back to where it came from.

	*/

	const app = frontend_context.get();
	const { terminals, terminal_presets } = app;

	const active = $derived(terminals.active);
	const new_terminal_title = $derived(
		`new terminal in ${terminals.default_cwd() ?? 'the daemon’s folder'}`
	);
	const hide_title = 'hide the panel' + to_keymap_title_suffix('panel_toggle');

	let root: HTMLElement | undefined = $state.raw();

	/** Each terminal's view, to focus — `bind:this` targets, not reactive. */
	const views: Record<Uuid, TerminalPanelView | null | undefined> = {};

	// a request made before the panel mounted is not for it
	let focus_requests_handled = untrack(() => terminals.focus_requests);
	$effect(() => {
		const requests = terminals.focus_requests;
		if (requests === focus_requests_handled) return;
		focus_requests_handled = requests;
		const id = untrack(() => terminals.active?.id);
		if (!id) return;
		// once the shown view's `inert` lifts
		void tick().then(() => views[id]?.focus());
	});

	/** Where the focus was before it entered the panel. */
	let return_focus: HTMLElement | null = null;

	const onfocusin = (e: FocusEvent): void => {
		const from = e.relatedTarget;
		if (from instanceof Node && root?.contains(from)) return;
		// from the page or another window, there's nowhere to go back to
		return_focus = from instanceof HTMLElement ? from : null;
	};

	// before the hidden panel turns inert, which would drop the focus to the page
	$effect.pre(() => {
		if (app.workspace.show_panel) return;
		untrack(() => {
			const focused = document.activeElement;
			if (!(focused instanceof HTMLElement) || !root?.contains(focused)) return;
			const target = return_focus;
			return_focus = null;
			if (target?.isConnected) target.focus();
			else focused.blur();
		});
	});
</script>

<section
	class="terminal-panel"
	aria-label="panel"
	{...{ [TERMINAL_PANEL_ATTRIBUTE]: '' }}
	bind:this={root}
	{onfocusin}
>
	<div class="terminal-panel-toolbar">
		<button
			type="button"
			class="plain"
			title={new_terminal_title}
			aria-label={new_terminal_title}
			onclick={() => app.intents.terminal_open()}
		>
			<Icon data={icon_add} />
		</button>
		<PopoverButton position="top" align="start" class="plain" title="terminal presets">
			presets <span aria-hidden="true">▾</span>
			{#snippet popover_content(popover)}
				<div class="terminal-panel-popover p_sm shade_00 shadow_bottom_md border_radius_xs">
					<TerminalPresetBar
						presets={terminal_presets.items.values}
						onrun={(preset) => {
							app.intents.terminal_preset_run({ preset_id: preset.id });
							popover.hide();
						}}
						oncreate={(name, command, args) => terminal_presets.add({ name, command, args })}
						ondelete={(preset) => terminal_presets.remove(preset.id)}
					/>
				</div>
			{/snippet}
		</PopoverButton>
		<div class="flex:1"></div>
		{#if active}
			<button
				type="button"
				class="plain"
				title="restart {active.display_label}"
				aria-label="restart {active.display_label}"
				disabled={active.status === 'starting' || active.closing}
				onclick={() => void app.intents.terminal_restart({ id: active.id })}
			>
				<Icon data={icon_retry} />
			</button>
		{/if}
		<button
			type="button"
			class="plain"
			title={hide_title}
			aria-label={hide_title}
			onclick={() => app.intents.panel_toggle({ show: false })}
		>
			<Icon data={icon_remove} />
		</button>
	</div>
	<div class="terminal-panel-body">
		<div class="terminal-panel-screens">
			{#each terminals.items.values as terminal (terminal.id)}
				<div
					class="terminal-panel-screen"
					class:shown={terminal === active}
					inert={terminal !== active}
				>
					<TerminalPanelView bind:this={views[terminal.id]} {terminal} />
				</div>
			{/each}
			{#if !terminals.listed.length}
				<p class="terminal-panel-empty">
					no terminals
					<button type="button" onclick={() => app.intents.terminal_open()}>new terminal</button>
				</p>
			{/if}
		</div>
		{#if terminals.listed.length}
			<ul class="terminal-panel-list" aria-label="terminals">
				{#each terminals.listed as terminal (terminal.id)}
					{@const status = format_terminal_status(terminal)}
					<li class:selected={terminal === active}>
						<button
							type="button"
							class="plain terminal-panel-pick"
							title="{terminal.display_label} — {status}"
							aria-label="{terminal.display_label}, {status}"
							aria-current={terminal === active || undefined}
							onclick={() => app.intents.terminal_select({ id: terminal.id })}
						>
							<span
								class="terminal-panel-status status-{terminal.status}"
								class:ended-badly={terminal.status === 'exited' && terminal.exit_code !== 0}
								aria-hidden="true"
							></span>
							<span class="ellipsis">{terminal.display_label}</span>
						</button>
						<button
							type="button"
							class="plain"
							title={terminal.running ? 'close and remove' : 'remove'}
							aria-label="{terminal.running
								? 'close and remove'
								: 'remove'} {terminal.display_label}"
							disabled={terminal.closing}
							onclick={() => void app.intents.terminal_remove({ id: terminal.id })}
						>
							<Icon data={icon_remove} />
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>

<style>
	.terminal-panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		border-top: var(--border_width) solid var(--border_color);
	}
	.terminal-panel-toolbar {
		display: flex;
		align-items: center;
		gap: var(--space_xs);
		padding: var(--space_xs3) var(--space_xs);
		font-size: var(--font_size_sm);
	}
	/* the panel's buttons, compact to fit its toolbar and list rows */
	.terminal-panel-toolbar :global(button),
	.terminal-panel-list button {
		min-height: 0;
		height: auto;
		padding: var(--space_xs3) var(--space_xs);
		font-size: inherit;
	}
	.terminal-panel-popover {
		min-width: 240px;
		max-width: min(480px, 90vw);
		border: var(--border_width) solid var(--border_color);
	}
	.terminal-panel-body {
		flex: 1;
		min-height: 0;
		display: flex;
	}
	/* the views overlap here: each fills the box, and only the shown one is visible */
	.terminal-panel-screens {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.terminal-panel-screen {
		position: absolute;
		inset: 0;
		visibility: hidden;
	}
	/* `inherit`, not `visible`: a visible child shows through the hidden panel's `hidden` */
	.terminal-panel-screen.shown {
		visibility: inherit;
	}
	.terminal-panel-empty {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space_sm);
		height: 100%;
		margin: 0;
	}
	.terminal-panel-list {
		width: min(240px, 30%);
		overflow: auto;
		scrollbar-width: thin;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--font_size_sm);
		border-left: var(--border_width) solid var(--border_color);
	}
	.terminal-panel-list li {
		display: flex;
		align-items: center;
	}
	.terminal-panel-list li.selected {
		background: var(--shade_10);
	}
	.terminal-panel-pick {
		flex: 1;
		min-width: 0;
		justify-content: flex-start;
		gap: var(--space_xs);
		font-family: monospace;
	}
	/* the process's status as a dot: live, ended well, or ended badly */
	.terminal-panel-status {
		flex-shrink: 0;
		width: 0.5em;
		height: 0.5em;
		border-radius: 50%;
		background: var(--text_50);
	}
	.terminal-panel-status.status-running {
		background: var(--palette_a_60);
	}
	.terminal-panel-status.status-starting {
		background: transparent;
		border: var(--border_width) solid var(--palette_a_60);
	}
	.terminal-panel-status.status-failed,
	.terminal-panel-status.status-lost,
	.terminal-panel-status.ended-badly {
		background: var(--palette_c_60);
	}
</style>
