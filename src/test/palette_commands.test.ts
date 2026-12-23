// @vitest-environment jsdom

import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import {
	PALETTE_FILES_MAX,
	create_palette_file_commands,
	to_palette_file_entries,
	create_palette_commands,
	filter_palette_commands,
	to_palette_recency,
	to_palette_recent_key,
	type PaletteCommand
} from '#lib/palette_commands.ts';

import { to_file_tab_address } from '#lib/tab_address.ts';
import { write_diskfile } from './diskfile_tree_test_helpers.ts';

const navigation = vi.hoisted(() => ({ goto: vi.fn((_url: string) => Promise.resolve()) }));
vi.mock('$app/navigation', () => navigation);

const MD = parse_or_throw(DiskfilePath, '/w/a/x.md');
const TXT = parse_or_throw(DiskfilePath, '/w/b.txt');

let app: Frontend;

beforeEach(() => {
	app = new Frontend();
	app.zzz_dir = '/w/';
	write_diskfile(app, MD);
	write_diskfile(app, TXT);
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

const labels = (commands: ReadonlyArray<PaletteCommand>): Array<string> =>
	commands.map((c) => c.label);

const find = (label: string): PaletteCommand => {
	const command = create_palette_commands(app, '/').find((c) => c.label === label);
	assert.ok(command, `a "${label}" command`);
	return command;
};

describe('to_palette_recent_key', () => {
	test('drops the path, so a command is one whatever the file', () => {
		assert.strictEqual(to_palette_recent_key('tab_close', { path: MD }), 'tab_close');
		assert.strictEqual(
			to_palette_recent_key('tab_close', {
				tab: { kind: 'file', path: MD },
				group: create_uuid()
			}),
			'tab_close'
		);
		assert.strictEqual(to_palette_recent_key('tab_reopen_closed', undefined), 'tab_reopen_closed');
		assert.strictEqual(to_palette_recent_key('tab_reopen_closed', null), 'tab_reopen_closed');
		assert.strictEqual(
			to_palette_recent_key('markdown_mode_set', { tab: to_file_tab_address(MD), mode: 'source' }),
			to_palette_recent_key('markdown_mode_set', { mode: 'source', tab: to_file_tab_address(TXT) })
		);
		assert.notStrictEqual(
			to_palette_recent_key('markdown_mode_set', { tab: to_file_tab_address(MD), mode: 'source' }),
			to_palette_recent_key('markdown_mode_set', { tab: to_file_tab_address(MD), mode: 'preview' })
		);
	});

	test("drops a toggle's direction, so a shortcut's toggle counts for the palette's entry", () => {
		assert.strictEqual(to_palette_recent_key('nav_toggle', { show: false }), 'nav_toggle');
		assert.strictEqual(to_palette_recent_key('nav_toggle', undefined), 'nav_toggle');
		assert.strictEqual(
			to_palette_recent_key('diff_split_toggle', { split: true }),
			'diff_split_toggle'
		);
	});
});

describe('create_palette_commands', () => {
	test('with no tab, only the commands that need none', () => {
		const all = labels(create_palette_commands(app, '/')).filter((l) => !l.startsWith('go '));
		assert.deepEqual(all, [
			'show the files as a list',
			'collapse all folders',
			'hide the nav',
			'hide the sidebar',
			'show the auxbar',
			'show the panel',
			'open a new terminal',
			'run the terminal preset echo hello world',
			'run the terminal preset check',
			'run the terminal preset build',
			'run the terminal preset dev',
			'hide the file details'
		]);
	});

	test('the terminals: each not shown, and the shown one while the panel hides', () => {
		const a = app.terminals.add({ command: 'a' });
		const b = app.terminals.add({ command: 'b' });
		assert.includeMembers(labels(create_palette_commands(app, '/')), [
			'show the terminal $ a',
			'show the terminal $ b'
		]);
		app.intents.terminal_select({ id: b.id });
		const all = labels(create_palette_commands(app, '/'));
		assert.include(all, 'show the terminal $ a');
		assert.notInclude(all, 'show the terminal $ b', 'shown already');
		assert.include(all, 'hide the panel');
		const command = create_palette_commands(app, '/').find(
			(c) => c.label === 'show the terminal $ a'
		);
		command!.run();
		assert.strictEqual(app.terminals.active, a);
	});

	test('the terminals offered are the panel’s, not another project’s', () => {
		const project = (root: string) => ({
			root: parse_or_throw(DiskfileDirectoryPath, root),
			name: root
		});
		app.projects.add(project('/p/'));
		app.projects.add(project('/q/'));
		app.terminals.add({ command: 'mine', cwd: '/p/x' });
		app.terminals.add({ command: 'theirs', cwd: '/q' });
		const all = labels(create_palette_commands(app, '/'));
		assert.include(all, 'show the terminal $ mine');
		assert.notInclude(all, 'show the terminal $ theirs');
	});

	test("a markdown file's tab adds its tab, reveal, and the modes not shown", () => {
		app.intents.tab_open({ tab: { kind: 'file', path: MD } });
		const all = labels(create_palette_commands(app, '/'));
		assert.includeMembers(all, [
			'keep the preview tab open',
			'close the tab',
			'rename the file',
			'reveal the file in the tree',
			'show the markdown preview',
			'show the markdown source'
		]);
		assert.notInclude(all, 'show the markdown split view', 'the mode already shown');
		app.intents.tab_pin({ tab: { kind: 'file', path: MD } });
		assert.notInclude(labels(create_palette_commands(app, '/')), 'keep the preview tab open');
	});

	test('a file that is not markdown gets no markdown modes', () => {
		app.intents.tab_open({ tab: { kind: 'file', path: TXT }, permanent: true });
		assert.notOk(labels(create_palette_commands(app, '/')).some((l) => l.includes('markdown')));
	});

	test("a file's tab offers comparing it, then stopping, and runs the intent", () => {
		app.intents.tab_open({ tab: { kind: 'file', path: TXT }, permanent: true });
		assert.notInclude(labels(create_palette_commands(app, '/')), 'stop comparing the file');
		find('compare the file with the disk').run();
		const tab = app.editor.active_group.get(to_file_tab_address(TXT));
		assert.strictEqual(tab?.compare_base, 'disk');
		const all = labels(create_palette_commands(app, '/'));
		assert.notInclude(all, 'compare the file with the disk');
		find('stop comparing the file').run();
		assert.isNull(tab?.compare_base);
	});

	test("an audio file's tab offers no compare, its view having no diff", () => {
		const audio = parse_or_throw(DiskfilePath, '/w/c.mp3');
		write_diskfile(app, audio);
		app.intents.tab_open({ tab: { kind: 'file', path: audio }, permanent: true });
		const all = labels(create_palette_commands(app, '/'));
		assert.notInclude(all, 'compare the file with the disk');
		assert.notInclude(all, 'stop comparing the file');
	});

	test('a file that can not load, or a transcript, offers no compare', () => {
		const binary = write_diskfile(app, '/w/d.bin');
		binary.content = null;
		binary.unloaded_status = 'unloadable';
		app.intents.tab_open({ tab: { kind: 'file', path: binary.path }, permanent: true });
		assert.notInclude(labels(create_palette_commands(app, '/')), 'compare the file with the disk');
		const transcript = write_diskfile(app, '/w/e.mp3.transcript.json');
		app.intents.tab_open({ tab: { kind: 'file', path: transcript.path }, permanent: true });
		assert.notInclude(labels(create_palette_commands(app, '/')), 'compare the file with the disk');
	});

	test('while comparing, the palette switches the diff between one column and two', () => {
		app.intents.tab_open({ tab: { kind: 'file', path: TXT }, permanent: true });
		app.intents.file_compare_set({ tab: to_file_tab_address(TXT), base: 'disk' });
		find('show the diff side by side').run();
		assert.isTrue(app.workspace.diff_split);
		find('show the diff in one column').run();
		assert.isFalse(app.workspace.diff_split);
	});

	test("reopen shows only with a closed tab, and back / forward are the browser's", () => {
		app.intents.tab_open({ tab: { kind: 'file', path: MD }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'file', path: TXT }, permanent: true });
		assert.notInclude(labels(create_palette_commands(app, '/')), 'reopen the closed tab');
		find('close the tab').run();
		assert.include(labels(create_palette_commands(app, '/')), 'reopen the closed tab');
		assert.notInclude(labels(create_palette_commands(app, '/')), 'go back');
		assert.notInclude(labels(create_palette_commands(app, '/')), 'go forward');
	});

	test('off the workbench no command acts on the hidden tabs', () => {
		app.intents.tab_open({ tab: { kind: 'file', path: MD }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'file', path: TXT }, permanent: true });
		app.intents.tab_close({ tab: { kind: 'file', path: TXT } });
		const tab_commands = [
			'close the tab',
			'reopen the closed tab',
			'show the markdown source',
			'reveal the file in the tree'
		];
		assert.includeMembers(labels(create_palette_commands(app, '/settings')), tab_commands);
		for (const route_id of ['/about', '/tabs', null]) {
			const all = labels(create_palette_commands(app, route_id));
			for (const label of tab_commands) assert.notInclude(all, label, String(route_id));
			assert.include(all, 'show the files as a list', 'the explorer still offers its own');
		}
	});

	test('running a command calls its intent with the input bound from app state', () => {
		app.intents.tab_open({ tab: { kind: 'file', path: MD }, permanent: true });
		find('show the markdown source').run();
		find('show the files as a list').run();
		find('reveal the file in the tree').run();
		assert.deepEqual(
			app.recent_intents.entries.slice(1).map((entry) => [entry.method, entry.input]),
			[
				['markdown_mode_set', { tab: to_file_tab_address(MD), mode: 'source' }],
				['explorer_mode_set', { mode: 'list' }],
				['file_reveal', { path: MD }]
			]
		);
		assert.strictEqual(
			app.editor.active_group.get(to_file_tab_address(MD))?.markdown_mode,
			'source'
		);
		// the opposite commands now
		const all = labels(create_palette_commands(app, '/'));
		assert.include(all, 'show the files as a list');
		assert.include(all, 'show the markdown split view');
		assert.notInclude(all, 'show the markdown source');
	});

	test('the panel toggles name the way they go, and set it', () => {
		find('hide the nav').run();
		assert.isFalse(app.workspace.show_nav);
		find('show the nav').run();
		assert.isTrue(app.workspace.show_nav);
		find('show the auxbar').run();
		assert.isTrue(app.workspace.panes.auxbar.show);
		assert.include(labels(create_palette_commands(app, '/')), 'hide the auxbar');
	});

	test("a command shows its intent's chords from the keymap", () => {
		assert.strictEqual(find('hide the nav').chord, 'backtick `');
		assert.strictEqual(find('show the auxbar').chord, '~');
		assert.strictEqual(find('hide the sidebar').chord, 'Ctrl+B');
		assert.isUndefined(find('hide the file details').chord);
	});

	test('collapsing and expanding all folders are commands, not intents', () => {
		const { tree } = app.diskfiles.explorer;
		app.intents.file_reveal({ path: MD });
		const expanded = Array.from(tree.expanded);
		assert.notInclude(labels(create_palette_commands(app, '/')), 'expand all folders');
		const collapse = find('collapse all folders');
		assert.isNull(collapse.recent_key);
		const before = app.recent_intents.entries.length;
		collapse.run();
		assert.strictEqual(tree.expanded.size, 0);
		assert.isFalse(tree.has_expanded);
		assert.notInclude(labels(create_palette_commands(app, '/')), 'collapse all folders');
		const expand = find('expand all folders');
		assert.isNull(expand.recent_key);
		expand.run();
		assert.deepEqual(Array.from(tree.expanded), expanded, 'what the collapse closed');
		assert.isTrue(tree.has_expanded);
		assert.strictEqual(app.recent_intents.entries.length, before, 'nothing recorded');
	});

	test('every key is unique', () => {
		app.intents.tab_open({ tab: { kind: 'file', path: MD } });
		app.intents.file_reveal({ path: MD });
		const keys = create_palette_commands(app, '/').map((c) => c.key);
		assert.strictEqual(new Set(keys).size, keys.length);
	});
});

describe('the page and project commands', () => {
	test('every view but the one shown, each going there', () => {
		app.intents.sidebar_toggle({ view: 'files', show: true });
		const all = labels(create_palette_commands(app, '/'));
		assert.includeMembers(all, ['go to chats', 'go to projects', 'go to settings']);
		assert.notInclude(all, 'go to files', 'the sidebar shows it');
		assert.notInclude(all, 'go home', 'an empty editor area is home');
		const command = create_palette_commands(app, '/').find((c) => c.label === 'go to settings');
		assert.ok(command);
		command.run();
		assert.deepEqual(app.recent_intents.entries.at(-1)?.input, { view: 'settings' });
		assert.deepEqual(app.editor.active_group.selected_tab?.address, {
			kind: 'view',
			view: 'settings'
		});
		assert.deepEqual(
			navigation.goto.mock.calls.map((call) => call[0]),
			[],
			'the URL follows the tab'
		);
		const after = labels(create_palette_commands(app, '/'));
		assert.notInclude(after, 'go to settings', 'its tab selected');
		assert.include(after, 'go home', 'beside a tab, a home tab');
		app.intents.sidebar_toggle({ show: false });
		assert.include(labels(create_palette_commands(app, '/')), 'go to files', 'the sidebar hidden');
	});

	test("home's own tab selected is home shown, another tab beside it isn't", () => {
		app.intents.view_show({ view: 'settings' });
		app.intents.tab_open({ tab: { kind: 'view', view: 'home' }, permanent: true });
		assert.notInclude(labels(create_palette_commands(app, '/')), 'go home');
		assert.include(labels(create_palette_commands(app, '/about')), 'go home', 'its tab hidden');
		app.intents.view_show({ view: 'settings' });
		assert.include(labels(create_palette_commands(app, '/')), 'go home');
	});

	test('going to a sidebar view asks the sidebar for the focus, a toggle doesn’t', () => {
		app.intents.sidebar_toggle({ view: 'files', show: true });
		find('go to chats').run();
		assert.strictEqual(app.workspace.sidebar_view, 'chats');
		assert.isTrue(app.ui.pending_sidebar_focus);
		app.ui.pending_sidebar_focus = false;
		find('hide the sidebar').run();
		find('show the sidebar').run();
		assert.isFalse(app.ui.pending_sidebar_focus);
	});

	test('off the workbench, the route’s own view is the one shown — no editor area', () => {
		const on_about = labels(create_palette_commands(app, '/about'));
		assert.notInclude(on_about, 'go to about');
		assert.include(on_about, 'go home', 'the empty area isn’t shown');
		app.intents.view_show({ view: 'settings' });
		assert.include(labels(create_palette_commands(app, '/tabs')), 'go to settings');
		assert.include(labels(create_palette_commands(app, null)), 'go to about', 'a page not found');
		assert.include(labels(create_palette_commands(app, '/')), 'go to about');
	});
});

describe('the file mode', () => {
	test('"go to a file" switches the mode, offered once a file it lists is indexed', () => {
		const command = create_palette_commands(app, '/').find((c) => c.label === 'go to a file');
		assert.ok(command);
		assert.strictEqual(command.mode, 'files');
	});

	test('ranks a name match first, then a folder or word, then inside one; home as ~', () => {
		app.home_dir = parse_or_throw(DiskfileDirectoryPath, '/w/');
		write_diskfile(app, '/w/x/readme.md');
		write_diskfile(app, '/w/readme/a.md');
		write_diskfile(app, '/w/myreadme.txt');
		const { commands, total } = create_palette_file_commands(
			app,
			to_palette_file_entries(app),
			'README'
		);
		assert.deepEqual(labels(commands), ['~/x/readme.md', '~/readme/a.md', '~/myreadme.txt']);
		assert.strictEqual(total, 3);
		assert.deepEqual(
			labels(create_palette_file_commands(app, to_palette_file_entries(app), '').commands),
			['~/a/x.md', '~/b.txt', '~/myreadme.txt', '~/readme/a.md', '~/x/readme.md'],
			'every file, by path, with no query'
		);
	});

	test('a match at the path’s own start is a folder’s, below a name’s', () => {
		write_diskfile(app, '/w/wx.md');
		const { commands } = create_palette_file_commands(app, to_palette_file_entries(app), '/w');
		// `/w` names `wx.md` by the slash before its name; every path also starts with it
		assert.deepEqual(labels(commands).slice(0, 1), ['/w/wx.md']);
	});

	test('a query starting with a slash matches a name by the slash before it', () => {
		const { commands } = create_palette_file_commands(app, to_palette_file_entries(app), '/b');
		assert.deepEqual(labels(commands), ['/w/b.txt']);
	});

	test('lists the window’s project’s files and the app directory’s, not another project’s', () => {
		const project = (root: string) => ({
			root: parse_or_throw(DiskfileDirectoryPath, root),
			name: root
		});
		app.projects.add(project('/p/'));
		app.projects.add(project('/q/'));
		write_diskfile(app, '/p/mine.md', '/p/');
		write_diskfile(app, '/q/theirs.md', '/q/');
		const paths = (): Array<string> => to_palette_file_entries(app).map((entry) => entry.path);
		assert.deepEqual(paths(), ['/p/mine.md', '/w/a/x.md', '/w/b.txt']);
		app.intents.project_activate({ root: parse_or_throw(DiskfileDirectoryPath, '/q/') });
		assert.deepEqual(paths(), ['/q/theirs.md', '/w/a/x.md', '/w/b.txt']);
	});

	test('with no file indexed there is no "go to a file"', () => {
		const empty = new Frontend();
		assert.notInclude(labels(create_palette_commands(empty, '/')), 'go to a file');
		empty.dispose();
	});

	test('with every indexed file outside the explorer’s roots there is no "go to a file"', () => {
		const other = new Frontend();
		other.zzz_dir = '/w/';
		const project = (root: string) => ({
			root: parse_or_throw(DiskfileDirectoryPath, root),
			name: root
		});
		other.projects.add(project('/p/'));
		other.projects.add(project('/q/'));
		write_diskfile(other, '/q/theirs.md', '/q/');
		assert.deepEqual(to_palette_file_entries(other), []);
		assert.notInclude(labels(create_palette_commands(other, '/')), 'go to a file');
		other.intents.project_activate({ root: parse_or_throw(DiskfileDirectoryPath, '/q/') });
		assert.include(labels(create_palette_commands(other, '/')), 'go to a file');
		other.dispose();
	});

	test('the best matches survive the cap, whatever their path', () => {
		for (let i = 0; i <= PALETTE_FILES_MAX; i++) write_diskfile(app, `/w/a/many/xmany${i}.txt`);
		write_diskfile(app, '/w/zz/many.md');
		const { commands } = create_palette_file_commands(app, to_palette_file_entries(app), 'many');
		assert.strictEqual(commands[0]?.label, '/w/zz/many.md', 'a name match, sorted last by path');
	});

	test('lists at most the cap, counting every match', () => {
		for (let i = 0; i <= PALETTE_FILES_MAX; i++) write_diskfile(app, `/w/many/f${i}.txt`);
		const { commands, total } = create_palette_file_commands(
			app,
			to_palette_file_entries(app),
			'many'
		);
		assert.strictEqual(commands.length, PALETTE_FILES_MAX);
		assert.strictEqual(total, PALETTE_FILES_MAX + 1);
	});

	test('a file opens in a preview tab, wherever the window is', () => {
		const [first] = create_palette_file_commands(
			app,
			to_palette_file_entries(app),
			'b.txt'
		).commands;
		assert.ok(first);
		first.run();
		assert.strictEqual(app.editor.active_group.preview_tab?.path, TXT);
		assert.deepEqual(
			app.recent_intents.entries.map((e) => [e.method, e.input]),
			[['tab_open', { tab: { kind: 'file', path: TXT } }]]
		);
	});
});

describe('the project commands', () => {
	test('the other open projects, by root where two share a name', () => {
		const info = (root: string) => ({
			root: parse_or_throw(DiskfileDirectoryPath, root),
			name: 'zzz'
		});
		app.projects.add(info('/a/zzz/'));
		app.projects.add(info('/b/zzz/'));
		app.projects.add({ root: parse_or_throw(DiskfileDirectoryPath, '/c/other/'), name: 'other' });
		const all = labels(create_palette_commands(app, '/')).filter((l) => l.startsWith('switch'));
		// the first added is active
		assert.deepEqual(all, ['switch to the project /b/zzz', 'switch to the project other']);
	});
});

describe('filter_palette_commands', () => {
	const command = (label: string, recent_key: string | null = label): PaletteCommand => ({
		key: label,
		label,
		recent_key,
		run: () => undefined
	});
	const commands = [
		command('show the nav'),
		command('close the tab'),
		command('tabby thing'),
		command('the stabilizer'),
		command('collapse all folders', null)
	];

	test('an empty query keeps every command in order, the recently used first', () => {
		const recency = new Map([
			['tabby thing', 3],
			['close the tab', 7]
		]);
		assert.deepEqual(labels(filter_palette_commands(commands, '  ', recency)), [
			'close the tab',
			'tabby thing',
			'show the nav',
			'the stabilizer',
			'collapse all folders'
		]);
	});

	test('ranks a match at the start, then at a word, then inside one, ignoring case', () => {
		assert.deepEqual(labels(filter_palette_commands(commands, 'TAB', new Map())), [
			'tabby thing',
			'close the tab',
			'the stabilizer'
		]);
	});

	test('a word-start match anywhere in the label counts, not just the first occurrence', () => {
		const list = [command('stab at tabs'), command('xtab')];
		assert.deepEqual(labels(filter_palette_commands(list, 'tab', new Map())), [
			'stab at tabs',
			'xtab'
		]);
	});

	test('the recently used lead within a rank', () => {
		const recency = new Map([['the stabilizer', 1]]);
		const list = [command('a tab'), command('b tab')];
		assert.deepEqual(labels(filter_palette_commands(list, 'tab', new Map([['b tab', 2]]))), [
			'b tab',
			'a tab'
		]);
		assert.deepEqual(labels(filter_palette_commands(commands, 'stab', recency)), [
			'the stabilizer'
		]);
	});

	test('no match, no commands', () => {
		assert.deepEqual(filter_palette_commands(commands, 'zzz', new Map()), []);
	});
});

describe('to_palette_recency', () => {
	test('keeps the newest applied call per key, skipping failures', () => {
		app.intents.nav_toggle({ show: false });
		app.intents.tab_open({ tab: { kind: 'file', path: MD }, permanent: true });
		app.intents.tab_close({ tab: { kind: 'file', path: MD } });
		app.intents.nav_toggle({ show: false });
		assert.throws(() => app.intents.nav_toggle({ show: 'no' } as never));
		const recency = to_palette_recency(app.recent_intents.entries);
		const entries = app.recent_intents.entries;
		assert.strictEqual(recency.get('nav_toggle'), entries[3]!.seq);
		assert.strictEqual(recency.get('tab_close'), entries[2]!.seq);
	});
});
