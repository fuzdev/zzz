/**
 * The components each kind of editor tab renders with — the Svelte half of
 * `EDITOR_TAB_KINDS`.
 *
 * @module
 */

import type { Component, Snippet } from 'svelte';

import type { TabAddress } from './action_specs.ts';
import type { EditorTab } from './editor_tab.svelte.ts';
import DiskfileTabView from './DiskfileTabView.svelte';
import DiskfileTabContextmenu from './DiskfileTabContextmenu.svelte';
import DiskfileTabActions from './DiskfileTabActions.svelte';
import ChatTabView from './ChatTabView.svelte';
import ChatTabContextmenu from './ChatTabContextmenu.svelte';
import ViewTabView from './ViewTabView.svelte';
import ViewTabContextmenu from './ViewTabContextmenu.svelte';
import TerminalTabView from './TerminalTabView.svelte';
import TerminalTabContextmenu from './TerminalTabContextmenu.svelte';

/** One kind of tab's components, for an address of that kind. */
export interface EditorTabView<TAddress extends TabAddress> {
	/**
	 * The tab's body, mounted while the tab is its group's selected one (or
	 * for as long as the tab is open, with `keep_mounted`) — given the tab for
	 * its view state (`EditorTab`), and its `address`, narrowed to the kind.
	 */
	readonly View: Component<{ tab: EditorTab; address: TAddress }>;
	/** Wraps the tab's strip item in the kind's context menu. */
	readonly Contextmenu: Component<{ tab: EditorTab; address: TAddress; children: Snippet }>;
	/** The kind's actions at the end of the group's strip, while the tab is selected, if any. */
	readonly Actions?: Component<{ tab: EditorTab; address: TAddress }> | undefined;
	/**
	 * Whether the body stays mounted, hidden, while another tab of its group
	 * is selected — a terminal's, whose emulator keeps parsing, so a tab
	 * switch replays nothing (`EditorGroupView`). Only while the group shows:
	 * another project's workspace, or a page outside the workbench, unmounts it.
	 */
	readonly keep_mounted?: boolean;
}

/** Every tab kind's components, by `kind`. */
export type EditorTabViews = {
	readonly [K in TabAddress['kind']]: EditorTabView<Extract<TabAddress, { kind: K }>>;
};

export const EDITOR_TAB_VIEWS: EditorTabViews = {
	file: {
		View: DiskfileTabView,
		Contextmenu: DiskfileTabContextmenu,
		Actions: DiskfileTabActions
	},
	chat: { View: ChatTabView, Contextmenu: ChatTabContextmenu },
	terminal: { View: TerminalTabView, Contextmenu: TerminalTabContextmenu, keep_mounted: true },
	view: { View: ViewTabView, Contextmenu: ViewTabContextmenu }
};

/** The components of `address`'s kind. */
export const to_editor_tab_view = <TAddress extends TabAddress>(
	address: TAddress
): EditorTabView<TAddress> => EDITOR_TAB_VIEWS[address.kind] as unknown as EditorTabView<TAddress>;
