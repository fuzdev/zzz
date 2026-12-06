// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid, type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import { to_workspace_json_without_shown_terminals } from '#lib/workspace_snapshot.ts';
import type { EditorGroup } from '#lib/editor_group.svelte.ts';
import type { Terminal } from '#lib/terminal.svelte.ts';
import type { TerminalTabAddress } from '#lib/action_specs.ts';
import { to_editor_tab_kind } from '#lib/editor_tab_kinds.ts';
import { from_url_tab_address, to_url_tab_address } from '#lib/location.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { install_fake_disk, type FakeDisk } from './diskfile_test_helpers.ts';

/**
 * Terminal tabs: a terminal's one view is the panel's or an editor tab's —
 * `terminal_move`, `tab_open` for a terminal, a split or a close moving it,
 * the panel listing only the rest.
 */

const SOURCE_DIR = '/w/';
const A = parse_or_throw(DiskfilePath, '/w/a.md');
const B = parse_or_throw(DiskfilePath, '/w/b.txt');

let app: Frontend;
let disk: FakeDisk;

beforeEach(async () => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
	await disk.load(A, '# a\n');
	await disk.load(B, 'b');
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

const add_terminal = (name: string, terminal_id: Uuid | null = create_uuid()): Terminal =>
	app.terminals.add({ name, command: 'sh', status: 'running', terminal_id });

const address_of = (terminal: Terminal): TerminalTabAddress => ({
	kind: 'terminal',
	id: terminal.id
});

const open = (path: DiskfilePath, group?: EditorGroup): void => {
	app.intents.tab_open({ tab: { kind: 'file', path }, permanent: true, group: group?.id });
};

/** How many tabs show `terminal`, across every open workspace's groups. */
const count_tabs = (terminal: Terminal): number =>
	app.editor.groups.filter((group) => group.has(address_of(terminal))).length;

const keys = (group: EditorGroup): Array<string> => group.ordered_tabs.map((t) => t.key);

describe('terminal_move', () => {
	test('to the editor: a permanent tab after the selected one, gone from the panel', () => {
		const t1 = add_terminal('one');
		const t2 = add_terminal('two');
		open(A);
		open(B);
		const group = app.editor.active_group;
		group.select_tab(group.get({ kind: 'file', path: A })!.id);
		assert.deepEqual(app.terminals.listed, [t1, t2]);

		assert.deepEqual(app.intents.terminal_move({ id: t1.id, to: 'editor' }), { found: true });
		assert.deepEqual(keys(group), [`file:${A}`, `terminal:${t1.id}`, `file:${B}`]);
		const tab = group.selected_tab;
		assert.ok(tab);
		assert.deepEqual(tab.address, address_of(t1));
		assert.notStrictEqual(group.preview_tab, tab, 'never a preview');
		assert.deepEqual(app.terminals.in_panel, [t2]);
		assert.deepEqual(app.terminals.listed, [t2]);
		assert.strictEqual(app.terminals.active, t2, 'the panel shows another');
		assert.strictEqual(app.ui.pending_element_to_focus_key, tab.id, 'its view asked to focus');
	});

	test('to the editor never takes the preview tab’s place', () => {
		const t1 = add_terminal('one');
		app.intents.tab_open({ tab: { kind: 'file', path: A } });
		const group = app.editor.active_group;
		const preview = group.preview_tab;
		assert.ok(preview);
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		assert.deepEqual(keys(group), [`file:${A}`, `terminal:${t1.id}`]);
		assert.strictEqual(group.preview_tab, preview, 'the preview stays');
	});

	test('to the panel: its tab gone, unremembered, the panel showing it; a group it empties closes', () => {
		const t1 = add_terminal('one');
		open(A);
		const first = app.editor.active_group;
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		app.intents.group_split({ tab: address_of(t1) });
		assert.strictEqual(app.workspace.groups.length, 2);
		app.workspace.panes.panel.show = false;

		assert.deepEqual(app.intents.terminal_move({ id: t1.id, to: 'panel' }), { found: true });
		assert.deepEqual(app.workspace.groups, [first], 'the emptied group closed');
		assert.isFalse(app.editor.terminal_ids.has(t1.id));
		assert.deepEqual(app.terminals.listed, [t1]);
		assert.strictEqual(app.terminals.active, t1);
		assert.isTrue(app.workspace.panes.panel.show);
		assert.isNull(first.reopen_last_closed_tab(), 'a move is not a close');
	});

	test('to a named group, moving it from another; an unknown terminal is not found', () => {
		const t1 = add_terminal('one');
		open(A);
		open(B);
		const first = app.editor.active_group;
		app.intents.group_split();
		const second = app.editor.active_group;
		app.intents.terminal_move({ id: t1.id, to: 'editor', group: first.id });
		assert.ok(first.get(address_of(t1)));
		app.intents.terminal_move({ id: t1.id, to: 'editor', group: second.id });
		assert.isUndefined(first.get(address_of(t1)), 'one tab: moved, not copied');
		assert.ok(second.get(address_of(t1)));
		assert.strictEqual(app.editor.active_group, second);
		assert.deepEqual(app.intents.terminal_move({ id: create_uuid(), to: 'editor' }), {
			found: false
		});
	});
});

describe('a terminal tab', () => {
	test('closing it sends the terminal back to the panel; a reopen moves it back', () => {
		const t1 = add_terminal('one');
		open(A);
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		const group = app.editor.active_group;
		assert.deepEqual(app.intents.tab_close({ tab: address_of(t1) }), { result: 'closed' });
		assert.deepEqual(app.terminals.listed, [t1]);
		assert.strictEqual(t1.status, 'running', 'the process lives on');
		app.intents.tab_reopen_closed();
		assert.ok(group.get(address_of(t1)));
		assert.deepEqual(app.terminals.listed, []);
	});

	test('a reopen in one group moves it from the tab another group took since', () => {
		const t1 = add_terminal('one');
		open(A);
		open(B);
		const first = app.editor.active_group;
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		app.intents.group_split({ tab: { kind: 'file', path: A } });
		const second = app.editor.active_group;
		app.intents.tab_close({ tab: address_of(t1), group: first.id });
		app.intents.terminal_move({ id: t1.id, to: 'editor', group: second.id });
		app.intents.tab_reopen_closed({ group: first.id });
		assert.ok(first.get(address_of(t1)));
		assert.isUndefined(second.get(address_of(t1)), 'one view');
		assert.strictEqual(count_tabs(t1), 1);
	});

	test('a closed project reopening drops its tab of a terminal another workspace shows now', () => {
		const t1 = add_terminal('one');
		const root = parse_or_throw(DiskfileDirectoryPath, '/r/');
		const parked = app.workspaces.add(root);
		app.editor.open_terminal(address_of(t1), parked.active_group);
		parked.active_group.insert(
			{ kind: 'file', path: A },
			{ markdown_mode: null, compare_base: null, text_position: null, preview_position: null },
			null
		);
		app.workspaces.remove(root);
		assert.deepEqual(app.terminals.in_panel, [t1], 'a parked tab doesn’t hold it');
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		const reopened = app.workspaces.add(root);
		assert.strictEqual(count_tabs(t1), 1);
		assert.isUndefined(reopened.active_group.get(address_of(t1)));
		assert.ok(reopened.active_group.get({ kind: 'file', path: A }), 'its other tabs come back');
	});

	test('a restored workspace’s JSON loses a terminal tab another shows; a group it empties goes', () => {
		const t1 = add_terminal('one');
		const t2 = add_terminal('two');
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		const json = app.workspace.to_json();
		const tab_json = (t: Terminal) => ({
			...json.groups[0]!.items[0]!,
			id: create_uuid(),
			address: address_of(t)
		});
		const g1 = { ...json.groups[0]!, id: create_uuid(), items: [tab_json(t1)] };
		const g2 = { ...json.groups[0]!, id: create_uuid(), items: [tab_json(t2)] };
		const restored = to_workspace_json_without_shown_terminals(
			app,
			{ ...json, groups: [g1, g2] },
			null
		);
		assert.deepEqual(
			restored.groups.map((g) => g.items.map((tab) => tab.address)),
			[[address_of(t2)]]
		);
		assert.strictEqual(
			to_workspace_json_without_shown_terminals(app, { ...json, groups: [g1] }, app.workspace)
				.groups[0]?.items.length,
			1,
			'its own tabs don’t count'
		);
	});

	test('in the no-project window’s tab, it comes back to the panel while a project shows', () => {
		const t1 = add_terminal('one');
		assert.strictEqual(app.workspace, app.workspaces.unscoped);
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		assert.deepEqual(app.terminals.in_panel, []);
		const root = parse_or_throw(DiskfileDirectoryPath, '/r/');
		app.projects.add({
			root,
			name: 'r',
			opened_at: '2026-12-06T00:00:00.000Z',
			kind: 'plain_dir',
			registry_path: null,
			fallback: null,
			entries: [],
			focused: [root],
			ignored: {},
			rev: 1
		});
		assert.notStrictEqual(app.workspace, app.workspaces.unscoped, 'a project shows');
		assert.deepEqual(app.terminals.in_panel, [t1], 'the hidden window’s tab is out of reach');
		app.workspace.panes.panel.show = false;
		app.terminals.show(t1);
		assert.strictEqual(app.terminals.active, t1);
		assert.isTrue(app.workspace.panes.panel.show, 'shown in the panel, not the hidden tab');
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		assert.strictEqual(count_tabs(t1), 1, 'moved out of the hidden window');
		assert.ok(app.workspace.active_group.get(address_of(t1)));
	});

	test('a project restored while the no-project window hides: a stale hidden tab never wins', () => {
		const t1 = add_terminal('one');
		const info = (root: DiskfileDirectoryPath) => ({
			root,
			name: root,
			opened_at: '2026-12-06T00:00:00.000Z',
			kind: 'plain_dir' as const,
			registry_path: null,
			fallback: null,
			entries: [],
			focused: [root],
			ignored: {},
			rev: 1
		});
		const p1 = parse_or_throw(DiskfileDirectoryPath, '/p1/');
		const p2 = parse_or_throw(DiskfileDirectoryPath, '/p2/');
		// P2's workspace parks with the terminal in a tab
		app.projects.add(info(p2));
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		app.projects.remove_by_root(p2);
		assert.strictEqual(app.workspace, app.workspaces.unscoped);
		// moved into the shown no-project window, then two projects open, P2 restored
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		app.projects.add(info(p1));
		app.projects.add(info(p2));
		app.projects.activate_root(p2);
		const shown = app.workspace;
		assert.strictEqual(shown.root, p2);
		assert.ok(shown.active_group.get(address_of(t1)), 'P2’s restored tab holds it');
		assert.strictEqual(app.editor.find_terminal_tab(t1.id)?.group, shown.active_group);
		app.intents.terminal_move({ id: t1.id, to: 'panel' });
		assert.strictEqual(count_tabs(t1), 0, 'every tab of it gone, the stale hidden one too');
		assert.deepEqual(app.terminals.in_panel, [t1]);
	});

	test('split right moves it, and refuses when it is the group’s only tab', () => {
		const t1 = add_terminal('one');
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		const first = app.editor.active_group;
		assert.deepEqual(app.intents.group_split(), { group: null }, 'it would empty the group');
		open(A);
		first.select_tab(first.get(address_of(t1))!.id);
		const { group } = app.intents.group_split();
		const second = app.workspace.groups.find((g) => g.id === group);
		assert.ok(second);
		assert.deepEqual(keys(first), [`file:${A}`]);
		assert.deepEqual(keys(second), [`terminal:${t1.id}`]);
	});

	test('tab_open moves it from the panel, permanent even when asked as a preview', () => {
		const t1 = add_terminal('one');
		app.intents.tab_open({ tab: address_of(t1) });
		const group = app.editor.active_group;
		const tab = group.get(address_of(t1));
		assert.ok(tab);
		assert.isUndefined(group.preview_tab);
		assert.deepEqual(app.terminals.in_panel, []);
	});

	test('removing the terminal closes its tab and drops it from the reopen stack', async () => {
		const t1 = add_terminal('one', null);
		t1.status = 'exited';
		open(A);
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		const group = app.editor.active_group;
		await app.intents.terminal_remove({ id: t1.id });
		assert.deepEqual(keys(group), [`file:${A}`]);
		app.intents.tab_reopen_closed();
		assert.isUndefined(group.get(address_of(t1)));
	});

	test('show selects its tab instead of the panel', () => {
		const t1 = add_terminal('one');
		open(A);
		app.intents.terminal_move({ id: t1.id, to: 'editor' });
		const group = app.editor.active_group;
		group.select_tab(group.get({ kind: 'file', path: A })!.id);
		app.workspace.panes.panel.show = false;
		app.terminals.show(t1);
		assert.deepEqual(group.selected_tab?.address, address_of(t1));
		assert.isFalse(app.workspace.panes.panel.show, 'the panel stays hidden');
	});

	test('presents its label and status, struck when the terminal is gone', () => {
		const t1 = add_terminal('one');
		const kind = to_editor_tab_kind(address_of(t1));
		assert.deepEqual(kind.present(app, address_of(t1)), {
			label: t1.display_label,
			title: undefined,
			status: '',
			struck: false,
			markers: []
		});
		t1.status = 'exited';
		t1.exit_code = 1;
		const exited = kind.present(app, address_of(t1));
		assert.strictEqual(exited.status, 'exited 1');
		assert.deepEqual(exited.markers, [{ text: '(exited)', class: 'text_50' }]);
		const gone = kind.present(app, { kind: 'terminal', id: create_uuid() });
		assert.isTrue(gone.struck);
		assert.strictEqual(gone.label, '[ended terminal]');
	});
});

describe('the URL’s terminal address', () => {
	test('names a terminal by its daemon id, its cell’s while it has none, and finds it back', () => {
		const terminal_id = create_uuid();
		const t1 = add_terminal('one', terminal_id);
		const by_daemon: TerminalTabAddress = { kind: 'terminal', id: terminal_id };
		assert.deepEqual(to_url_tab_address(app, address_of(t1)), by_daemon);
		assert.deepEqual(from_url_tab_address(app, by_daemon), address_of(t1));
		const starting = add_terminal('two', null);
		assert.deepEqual(to_url_tab_address(app, address_of(starting)), address_of(starting));
		assert.deepEqual(from_url_tab_address(app, address_of(starting)), address_of(starting));
		const dead: TerminalTabAddress = { kind: 'terminal', id: create_uuid() };
		assert.deepEqual(from_url_tab_address(app, dead), dead, 'kept, to say it’s gone');
	});
});
