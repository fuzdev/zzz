// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath } from '#lib/diskfile_types.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { write_diskfile } from './diskfile_tree_test_helpers.ts';
import { open_file_tab } from './diskfile_test_helpers.ts';

const SOURCE_DIR = '/w/';
const MD = parse_or_throw(DiskfilePath, '/w/a/b/x.md');
const TXT = parse_or_throw(DiskfilePath, '/w/c.txt');
const NONE = parse_or_throw(DiskfilePath, '/w/none.md');

let app: Frontend;

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.zzz_dir = SOURCE_DIR;
	write_diskfile(app, MD);
	write_diskfile(app, TXT);
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

describe('the explorer and markdown intents', () => {
	test('`explorer_mode_set` sets the mode, the same mode twice staying put', () => {
		assert.strictEqual(app.workspace.explorer_mode, 'tree');
		app.intents.explorer_mode_set({ mode: 'list' });
		assert.strictEqual(app.workspace.explorer_mode, 'list');
		app.intents.explorer_mode_set({ mode: 'list' });
		assert.strictEqual(app.workspace.explorer_mode, 'list');
		app.intents.explorer_mode_set({ mode: 'tree' });
		assert.strictEqual(app.workspace.explorer_mode, 'tree');
	});

	test('`file_reveal` shows the tree with the file active, its folders expanded', () => {
		const { explorer } = app.diskfiles;
		app.intents.sidebar_toggle({ view: 'chats', show: true });
		assert.deepEqual(app.intents.file_reveal({ path: MD }), { revealed: true });
		assert.strictEqual(app.workspace.explorer_mode, 'tree');
		assert.isTrue(app.workspace.panes.sidebar.show, 'in the sidebar');
		assert.strictEqual(app.workspace.sidebar_view, 'files');
		assert.strictEqual(explorer.tree.active_row?.path, MD);
		assert.isTrue(explorer.tree.expanded.has('/w/a/'));
	});

	test('`file_reveal` reveals a folder by its trailing-slash path', () => {
		assert.deepEqual(app.intents.file_reveal({ path: parse_or_throw(DiskfilePath, '/w/a/') }), {
			revealed: true
		});
		assert.strictEqual(app.diskfiles.explorer.tree.active_row?.kind, 'dir');
	});

	test('`file_reveal` of a path not in the tree reports it, the tree still shown', () => {
		const { explorer } = app.diskfiles;
		app.intents.sidebar_toggle({ show: false });
		app.recent_intents.clear();
		assert.deepEqual(app.intents.file_reveal({ path: NONE }), { revealed: false });
		assert.strictEqual(app.workspace.explorer_mode, 'tree');
		assert.isTrue(app.workspace.panes.sidebar.show, 'the explorer shown');
		assert.isUndefined(explorer.tree.active_row);
		const [entry] = app.recent_intents.entries;
		assert.strictEqual(entry?.outcome, 'applied', 'an expected no-op, not a failure');
	});

	test("`markdown_mode_set` sets the tab's mode, with no editing state made", () => {
		const tab = open_file_tab(app, MD);
		assert.deepEqual(app.intents.markdown_mode_set({ tab: tab.address, mode: 'source' }), {
			found: true
		});
		assert.isUndefined(app.diskfiles.find_editor_state(MD));
		assert.strictEqual(tab.markdown_mode, 'source');
		assert.strictEqual(tab.markdown_view_mode, 'source');
	});

	test('`markdown_mode_set` with no tab there keeps nothing', () => {
		assert.deepEqual(
			app.intents.markdown_mode_set({ tab: { kind: 'file', path: MD }, mode: 'preview' }),
			{ found: false }
		);
		assert.isUndefined(app.editor.active_group.get({ kind: 'file', path: MD }));
	});

	test('`markdown_mode_set` refuses a mode that is not one', () => {
		const tab = open_file_tab(app, MD);
		assert.throws(() =>
			app.intents.markdown_mode_set({ tab: tab.address, mode: 'sideways' as never })
		);
		assert.isNull(tab.markdown_mode);
	});
});
