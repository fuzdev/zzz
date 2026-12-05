/**
 * Helpers of the terminal panel (`TerminalPanel`): its DOM mark, which the
 * `terminal_toggle` intent reads to tell whether the focus is in the panel
 * (`is_focus_in_terminal_panel`), and its list's status text.
 *
 * @module
 */

import type { Terminal } from './terminal.svelte.ts';

/** The attribute `TerminalPanel` puts on its root. */
export const TERMINAL_PANEL_ATTRIBUTE = 'data-terminal-panel';

/** Whether the focus is in the terminal panel — its terminal views, list, or toolbar. */
export const is_focus_in_terminal_panel = (doc: Document = document): boolean =>
	doc.activeElement?.closest(`[${TERMINAL_PANEL_ATTRIBUTE}]`) != null;

/** A terminal's process status as the panel's list prints it. */
export const format_terminal_status = (
	terminal: Pick<Terminal, 'status' | 'exit_code'>
): string => {
	switch (terminal.status) {
		case 'starting':
		case 'running':
		case 'lost':
		case 'failed':
			return terminal.status;
		case 'exited':
			return `exited ${terminal.exit_code ?? '?'}`;
		case 'closed':
			return terminal.exit_code === null ? 'closed' : `closed (${terminal.exit_code})`;
	}
};
