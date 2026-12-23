/**
 * The command palette's commands (`CommandPalette`): the intents a user can
 * run from it, each with its input bound from app state — the selected tab's
 * path, the explorer's mode — plus a few commands that aren't a bound intent,
 * such as the tree's expand and collapse, and the files its file mode lists.
 *
 * @module
 */

import { all_intent_specs, type ViewName } from './action_specs.ts';
import type { LocalCallActionMethod } from './action_metatypes.ts';
import { to_diskfile_content_kind } from './diskfile_content_kind.ts';
import { prompt_rename_diskfile, to_home_path } from './diskfile_helpers.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import type { Frontend } from './frontend.svelte.ts';
import type { FrontendIntentsApi } from './intent_spec.ts';
import { MARKDOWN_VIEW_MODES, MARKDOWN_VIEW_MODE_LABELS } from './markdown_view_mode.ts';
import type { RecentIntent } from './recent_intents.svelte.ts';
import {
	LISTED_VIEW_NAMES,
	is_sidebar_view,
	is_workbench_route,
	to_route_outside_view
} from './views.ts';
import { KEYMAP, to_keymap_labels } from './keymap.ts';
import { to_file_tab_address } from './tab_address.ts';

/** One entry in the command palette. */
export interface PaletteCommand {
	/**
	 * Unique among the commands listed together: an intent's `recent_key`, a
	 * file's path, or the command's own name.
	 */
	readonly key: string;
	readonly label: string;
	/**
	 * The key a recent intent call matches it by (`to_palette_recent_key`),
	 * `null` for a command recent use doesn't rank, such as a file or the
	 * rename, which asks for its input.
	 */
	readonly recent_key: string | null;
	/**
	 * The keymap's chords for the command's intent, as shown, if any are bound.
	 * Except on `group_focus`, a chord calls the intent without the command's
	 * input, so it can do something else than `run`: "go to chats" shows Ctrl+B,
	 * which toggles the sidebar.
	 */
	readonly chord?: string | undefined;
	/** Runs the command — call it from an event handler, never a `$derived`. */
	readonly run: () => void;
	/**
	 * The palette's mode the command switches to, keeping the palette open,
	 * instead of closing it first — `run` is then a no-op.
	 */
	readonly mode?: PaletteMode | undefined;
}

/** What the palette lists: commands, or the indexed files to go to. */
export type PaletteMode = 'commands' | 'files';

/**
 * The most files the palette's file mode lists at once — enough to scroll,
 * few enough that a large index stays cheap to render; typing narrows it.
 */
export const PALETTE_FILES_MAX = 200;

const intent_labels: ReadonlyMap<string, string> = new Map(
	all_intent_specs.map((spec) => [spec.method, spec.label])
);

/**
 * The key a call is recognized by when ranking recently used commands: the
 * method and its input without what it acts on (a `path`, a `tab` address,
 * a `group`) and its show / hide or split direction, so closing one file's
 * tab counts as using "close the tab" whatever the tab, and a backtick's
 * `nav_toggle` counts for the palette's nav entry whichever way it goes.
 */
export const to_palette_recent_key = (method: string, input: unknown): string => {
	if (input === null || input === undefined) return method;
	if (typeof input !== 'object' || Array.isArray(input))
		return `${method} ${JSON.stringify(input)}`;
	const {
		path: _path,
		tab: _tab,
		group: _group,
		show: _show,
		split: _split,
		...rest
	} = input as Record<string, unknown>;
	const keys = Object.keys(rest).sort();
	if (!keys.length) return method;
	return `${method} ${JSON.stringify(rest, keys)}`;
};

type IntentInput<TMethod extends LocalCallActionMethod> = Parameters<
	FrontendIntentsApi[TMethod]
>[0];

/**
 * Creates the commands the palette offers now, in roster order. A command
 * with nothing to act on, such as a tab to close, is left out, and so is one for
 * what is current already, such as the explorer's mode or the view shown
 * (`is_view_shown`). Off the workbench (`is_workbench_route`), where the editor
 * area is hidden, every command on the tabs is left out too.
 *
 * Reads the app's state, so it re-runs inside a `$derived`.
 *
 * @param route_id - the shown page's SvelteKit route id (`page.route.id`),
 *   `null` for a page not found
 */
export const create_palette_commands = (
	app: Frontend,
	route_id: string | null
): Array<PaletteCommand> => {
	const commands: Array<PaletteCommand> = [];

	const add_intent = <TMethod extends LocalCallActionMethod>(
		method: TMethod,
		input: IntentInput<TMethod>,
		label: string = intent_labels.get(method) ?? method,
		after?: () => void
	): void => {
		const recent_key = to_palette_recent_key(method, input);
		const chords = to_keymap_labels(method);
		commands.push({
			key: recent_key,
			label,
			recent_key,
			chord: chords.length ? chords.join(' or ') : undefined,
			run: () => {
				(app.intents[method] as (input: IntentInput<TMethod>) => unknown)(input);
				after?.();
			}
		});
	};

	const add_command = (key: string, label: string, run: () => void): void => {
		commands.push({ key, label, recent_key: null, run });
	};

	const { diskfiles, workspace } = app;

	const { explorer_roots } = diskfiles;
	if (diskfiles.on_disk.some((record) => is_palette_file(record.id, explorer_roots))) {
		commands.push({
			key: 'files_mode',
			label: 'go to a file',
			recent_key: null,
			run: () => undefined,
			mode: 'files'
		});
	}
	const { active_group: group } = app.editor;
	const { tree } = diskfiles.explorer;
	// off the workbench (about, tabs, a page not found) the editor area is hidden: no command acts on its tabs
	const workbench = is_workbench_route(route_id);
	const selected_tab = workbench ? group.selected_tab : undefined;
	const path: DiskfilePath | null = workbench ? group.selected_path : null;

	// the selected tab
	if (selected_tab) {
		if (selected_tab.is_preview) add_intent('tab_pin', { tab: selected_tab.address });
		add_intent('tab_close', { tab: selected_tab.address });
	}
	// the selected file
	if (selected_tab && path) {
		// the name is asked for, so the command runs the prompt, which calls the intent
		if (diskfiles.can_rename(path)) {
			add_command('file_rename', intent_labels.get('file_rename') ?? 'rename the file', () => {
				void prompt_rename_diskfile(app.intents, path);
			});
		}
		// only the editor and markdown views show a diff, and only of content that can load
		const kind = to_diskfile_content_kind(path);
		if (
			(kind === 'other' || kind === 'markdown') &&
			diskfiles.peek(path)?.content_status !== 'unloadable'
		) {
			if (selected_tab.compare_base !== null) {
				add_intent(
					'file_compare_set',
					{ tab: selected_tab.address, base: null },
					'stop comparing the file'
				);
				add_intent(
					'diff_split_toggle',
					{ split: !workspace.diff_split },
					workspace.diff_split ? 'show the diff in one column' : 'show the diff side by side'
				);
			} else {
				add_intent(
					'file_compare_set',
					{ tab: selected_tab.address, base: 'disk' },
					'compare the file with the disk'
				);
			}
		}
	}
	if (workbench && group.recently_closed_tabs.length) {
		add_intent('tab_reopen_closed', undefined);
	}

	// the editor groups
	if (selected_tab) add_intent('group_split', undefined);
	if (workbench && workspace.groups.length > 1) {
		workspace.groups.forEach((g, index) => {
			if (g === group) return;
			const input = { index };
			const recent_key = to_palette_recent_key('group_focus', input);
			// the chord of this group's place, not every group's
			const chord = KEYMAP.find(
				(binding) => binding.method === 'group_focus' && binding.input.index === index
			)?.label;
			commands.push({
				key: recent_key,
				label: `focus the editor group ${index + 1}`,
				recent_key,
				chord,
				run: () => {
					app.intents.group_focus(input);
				}
			});
		});
	}

	// the file
	// a tab whose view edits — an image's or audio's has no editing state
	if (selected_tab && path && app.diskfiles.find_editor_state(path)) {
		add_intent('file_save', undefined);
	}

	// the explorer
	if (workspace.explorer_mode === 'tree') {
		add_intent('explorer_mode_set', { mode: 'list' }, 'show the files as a list');
	} else {
		add_intent('explorer_mode_set', { mode: 'tree' }, 'show the files as a tree');
	}
	if (path) add_intent('file_reveal', { path });
	if (tree.has_expanded) {
		add_command('tree_collapse_all', 'collapse all folders', () => tree.collapse_all());
	} else if (tree.rows.length) {
		add_command('tree_expand_all', 'expand all folders', () => tree.expand_all());
	}

	// the markdown view
	if (selected_tab && path && to_diskfile_content_kind(path) === 'markdown') {
		for (const mode of MARKDOWN_VIEW_MODES) {
			if (mode === selected_tab.markdown_view_mode) continue;
			add_intent(
				'markdown_mode_set',
				{ tab: selected_tab.address, mode },
				`show the markdown ${MARKDOWN_VIEW_MODE_LABELS[mode]}`
			);
		}
	}

	// the frame's panes
	add_intent(
		'nav_toggle',
		{ show: !workspace.show_nav },
		workspace.show_nav ? 'hide the nav' : 'show the nav'
	);
	const { panes } = workspace;
	add_intent(
		'sidebar_toggle',
		{ show: !panes.sidebar.show },
		panes.sidebar.show ? 'hide the sidebar' : 'show the sidebar'
	);
	add_intent(
		'auxbar_toggle',
		{ show: !panes.auxbar.show },
		panes.auxbar.show ? 'hide the auxbar' : 'show the auxbar'
	);
	add_intent(
		'panel_toggle',
		{ show: !panes.panel.show },
		panes.panel.show ? 'hide the panel' : 'show the panel'
	);

	// the terminals
	add_intent('terminal_open', undefined, 'open a new terminal');
	for (const preset of app.terminal_presets.items.values) {
		add_intent(
			'terminal_preset_run',
			{ preset_id: preset.id },
			`run the terminal preset ${preset.name || preset.command}`
		);
	}
	const { active } = app.terminals;
	for (const terminal of app.terminals.listed) {
		if (terminal === active && panes.panel.show) continue;
		add_intent(
			'terminal_select',
			{ id: terminal.id },
			`show the terminal ${terminal.display_label}`
		);
	}
	// a terminal's one view moves: the panel's shown one to the editor, the selected tab's back
	if (active) {
		add_intent(
			'terminal_move',
			{ id: active.id, to: 'editor' },
			`move the terminal ${active.display_label} to the editor`
		);
	}
	const selected_terminal =
		selected_tab?.address.kind === 'terminal'
			? app.terminals.items.get(selected_tab.address.id)
			: undefined;
	if (selected_terminal) {
		add_intent(
			'terminal_move',
			{ id: selected_terminal.id, to: 'panel' },
			`move the terminal ${selected_terminal.display_label} to the panel`
		);
	}

	add_intent(
		'diskfile_details_toggle',
		{ show: !workspace.show_diskfile_details },
		workspace.show_diskfile_details ? 'hide the file details' : 'show the file details'
	);

	// the other open projects
	const names: Map<string, number> = new Map();
	for (const project of app.projects.items.values) {
		names.set(project.name, (names.get(project.name) ?? 0) + 1);
	}
	for (const project of app.projects.items.values) {
		if (project.id === app.projects.active_id) continue;
		// by root where two share a name
		const name = names.get(project.name)! > 1 ? project.root_label : project.name;
		add_intent('project_activate', { root: project.root }, `switch to the project ${name}`);
	}

	// the views, but the one shown
	for (const view of LISTED_VIEW_NAMES) {
		if (is_view_shown(app, view, route_id)) continue;
		const label = view === 'home' ? 'go home' : `go to ${view}`;
		if (is_sidebar_view(view)) {
			// a go-to, so the view takes the focus, as VS Code's "show the explorer" does
			add_intent('sidebar_toggle', { view, show: true }, label, () => {
				app.ui.pending_sidebar_focus = true;
			});
		} else add_intent('view_show', { view }, label);
	}

	return commands;
};

/**
 * Whether `view` is shown already:
 *
 * - a sidebar view when the sidebar shows it
 * - on a workbench route, a view whose tab is the active group's selected one
 *   (a tab with an `id`, such as one prompt's, doesn't count), and home when
 *   that group has no tabs
 * - on any other route, the route's own view (`to_route_outside_view`)
 *
 * Doesn't read the URL's path, which follows the focused tab a navigation
 * later.
 */
export const is_view_shown = (app: Frontend, view: ViewName, route_id: string | null): boolean => {
	if (is_sidebar_view(view)) {
		const { panes, sidebar_view } = app.workspace;
		return panes.sidebar.show && sidebar_view === view;
	}
	if (!is_workbench_route(route_id)) return view === to_route_outside_view(route_id);
	const group = app.editor.active_group;
	if (view === 'home' && !group.ordered_tabs.length) return true;
	const address = group.selected_tab?.address;
	return address?.kind === 'view' && address.view === view && address.id === undefined;
};

/** Whether the file mode lists the indexed file at `path`: it's under one of the explorer's `roots`. */
const is_palette_file = (path: string, roots: ReadonlyArray<string>): boolean =>
	roots.some((root) => path.startsWith(root));

/** An indexed file as the palette's file mode matches it. */
export interface PaletteFileEntry {
	readonly path: DiskfilePath;
	/** The path with the home directory as `~`, what the palette shows. */
	readonly label: string;
	readonly lower: string;
	/** Where the file's name starts in `label`. */
	readonly name_start: number;
}

/**
 * The indexed files under the explorer's roots (`Diskfiles.explorer_roots`),
 * as the file mode matches them, sorted by label. Read it in a `$derived` of
 * its own, so a keystroke reuses it.
 */
export const to_palette_file_entries = (app: Frontend): Array<PaletteFileEntry> => {
	const home = app.home_dir;
	const roots = app.diskfiles.explorer_roots;
	const entries: Array<PaletteFileEntry> = [];
	for (const record of app.diskfiles.on_disk) {
		const path = record.id;
		if (!is_palette_file(path, roots)) continue;
		const label = to_home_path(path, home);
		entries.push({
			path,
			label,
			lower: label.toLowerCase(),
			name_start: label.lastIndexOf('/') + 1
		});
	}
	entries.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
	return entries;
};

/**
 * Where lowercase `q` falls in a file's label: `0` at its name's start (or at
 * the slash before the name, for a `q` starting with `/`), `1` at a folder's or
 * a word's start, `2` inside a word, `-1` nowhere.
 */
const to_file_match_rank = (entry: PaletteFileEntry, q: string): number => {
	const { lower, name_start } = entry;
	const slash = q.startsWith('/');
	if (lower.startsWith(q, slash ? name_start - 1 : name_start)) return 0;
	let index = lower.indexOf(q);
	if (index === -1) return -1;
	while (index !== -1) {
		if (slash || index === 0 || !/[a-z0-9]/.test(lower[index - 1]!)) return 1;
		index = lower.indexOf(q, index + 1);
	}
	return 2;
};

/**
 * The indexed files whose label holds `query` (ignoring case), best first —
 * a match at a name's start, then at a folder's or word's, then inside one,
 * ties by label — at most `PALETTE_FILES_MAX` of them. One pass over
 * `entries` (`to_palette_file_entries`), sorted already, so a keystroke
 * sorts nothing. Each opens its file (`tab_open`), in a preview tab unless the
 * active group has it open already.
 *
 * @returns the commands, and how many files matched in all
 */
export const create_palette_file_commands = (
	app: Frontend,
	entries: ReadonlyArray<PaletteFileEntry>,
	query: string
): { commands: Array<PaletteCommand>; total: number } => {
	const q = query.trim().toLowerCase();
	// by rank, each in label order, none longer than the cap the whole is cut to
	const buckets: Array<Array<PaletteFileEntry>> = [[], [], []];
	let total = 0;
	for (const entry of entries) {
		const rank = q ? to_file_match_rank(entry, q) : 0;
		if (rank === -1) continue;
		total++;
		const bucket = buckets[rank]!;
		if (bucket.length < PALETTE_FILES_MAX) bucket.push(entry);
	}
	const commands = buckets
		.flat()
		.slice(0, PALETTE_FILES_MAX)
		.map(({ path, label }): PaletteCommand => ({
			key: path,
			label,
			recent_key: null,
			run: () => {
				app.intents.tab_open({ tab: to_file_tab_address(path) });
			}
		}));
	return { commands, total };
};

/**
 * When each recently used command last ran, by `recent_key`: the `seq` of
 * the newest applied call.
 */
export const to_palette_recency = (
	entries: ReadonlyArray<RecentIntent>
): ReadonlyMap<string, number> => {
	const recency: Map<string, number> = new Map();
	for (const entry of entries) {
		if (entry.outcome !== 'applied') continue;
		recency.set(to_palette_recent_key(entry.method, entry.input), entry.seq);
	}
	return recency;
};

/**
 * Where lowercase `query` falls in `label`, ignoring the label's case: `0` at
 * its start, `1` at a word's start, `2` inside a word, `-1` nowhere.
 */
const to_match_rank = (label: string, query: string): number => {
	const lower = label.toLowerCase();
	let index = lower.indexOf(query);
	if (index === -1) return -1;
	if (index === 0) return 0;
	let rank = 2;
	while (index !== -1) {
		if (!/[a-z0-9]/.test(lower[index - 1]!)) {
			rank = 1;
			break;
		}
		index = lower.indexOf(query, index + 1);
	}
	return rank;
};

/**
 * The commands matching `query` — its text anywhere in the label, ignoring
 * case — best first: a match at the label's start, then at a word's start,
 * then inside a word; within each, the most recently used first, then roster
 * order. An empty query keeps every command, the recently used first.
 */
export const filter_palette_commands = (
	commands: ReadonlyArray<PaletteCommand>,
	query: string,
	recency: ReadonlyMap<string, number>
): Array<PaletteCommand> => {
	const q = query.trim().toLowerCase();
	const ranked: Array<{ command: PaletteCommand; rank: number; recent: number; index: number }> =
		[];
	for (let index = 0; index < commands.length; index++) {
		const command = commands[index]!;
		const rank = q ? to_match_rank(command.label, q) : 0;
		if (rank === -1) continue;
		const recent = command.recent_key === null ? 0 : (recency.get(command.recent_key) ?? 0);
		ranked.push({ command, rank, recent, index });
	}
	ranked.sort((a, b) => a.rank - b.rank || b.recent - a.recent || a.index - b.index);
	return ranked.map((r) => r.command);
};
