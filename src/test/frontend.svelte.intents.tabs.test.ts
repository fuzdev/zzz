// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath } from '#lib/diskfile_types.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { install_fake_disk, seed_diskfile, type FakeDisk } from './diskfile_test_helpers.ts';

const SOURCE_DIR = '/w/';
const A = parse_or_throw(DiskfilePath, '/w/a.md');
const B = parse_or_throw(DiskfilePath, '/w/b.txt');
const C = parse_or_throw(DiskfilePath, '/w/c.txt');
const NONE = parse_or_throw(DiskfilePath, '/w/none.txt');

let app: Frontend;
let disk: FakeDisk;

beforeEach(async () => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
	await disk.load(A, '# a\n\n## heading\n');
	await disk.load(B, 'b');
	await disk.load(C, 'c');
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

const tab_paths = (): Array<string> => app.editor.active_group.ordered_tabs.map((t) => t.path!);

describe('the tab intents', () => {
	test('`tab_open` previews by default, and opens for good when `permanent`', () => {
		const { active_group: tabs } = app.editor;
		app.intents.tab_open({ tab: { kind: 'file', path: A } });
		assert.strictEqual(tabs.selected_path, A);
		assert.strictEqual(tabs.preview_tab?.path, A);
		// the next preview replaces it
		app.intents.tab_open({ tab: { kind: 'file', path: B } });
		assert.deepEqual(tab_paths(), [B]);
		app.intents.tab_open({ tab: { kind: 'file', path: C }, permanent: true });
		assert.deepEqual(tab_paths(), [C]);
		assert.strictEqual(tabs.preview_tab, undefined);
		assert.strictEqual(app.diskfiles.selected_path, C);
	});

	test("`tab_open` with a fragment hands it to a markdown file's view", () => {
		app.intents.tab_open({ tab: { kind: 'file', path: A }, permanent: true, fragment: 'heading' });
		assert.strictEqual(app.diskfiles.get_editor_state_at(A)?.markdown_pending_fragment, 'heading');
	});

	test('`tab_select` and `tab_pin` find the tab by path', () => {
		const { active_group: tabs } = app.editor;
		app.intents.tab_open({ tab: { kind: 'file', path: A }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'file', path: B } });
		assert.deepEqual(app.intents.tab_select({ tab: { kind: 'file', path: A } }), { found: true });
		assert.strictEqual(tabs.selected_path, A);
		// selecting a preview tab keeps it a preview
		assert.deepEqual(app.intents.tab_select({ tab: { kind: 'file', path: B } }), { found: true });
		assert.strictEqual(tabs.preview_tab?.path, B);
		assert.deepEqual(app.intents.tab_pin({ tab: { kind: 'file', path: B } }), { found: true });
		assert.strictEqual(tabs.preview_tab, undefined);
		assert.deepEqual(app.intents.tab_select({ tab: { kind: 'file', path: NONE } }), {
			found: false
		});
		assert.deepEqual(app.intents.tab_pin({ tab: { kind: 'file', path: NONE } }), { found: false });
		assert.strictEqual(tabs.selected_path, B);
	});

	test('`tab_close` closes, asks first for a draft, or finds no tab', () => {
		const { editor } = app;
		app.intents.tab_open({ tab: { kind: 'file', path: A }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'file', path: B }, permanent: true });
		assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: A } }), {
			result: 'closed'
		});
		assert.deepEqual(tab_paths(), [B]);
		const b = seed_diskfile(app, B);
		assert.ok(b);
		app.diskfiles.get_editor_state(b).current_content = 'mine';
		assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: B } }), {
			result: 'asking'
		});
		assert.strictEqual(editor.pending_close_request?.tab?.path, B);
		assert.deepEqual(tab_paths(), [B]);
		assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: NONE } }), {
			result: 'no_tab'
		});
	});

	test('`tab_close` with no tab closes the selected one — the chord', () => {
		assert.deepEqual(app.intents.tab_close(), { result: 'no_tab' }, 'none selected');
		app.intents.tab_open({ tab: { kind: 'file', path: A }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'file', path: B }, permanent: true });
		assert.deepEqual(app.intents.tab_close(), { result: 'closed' });
		assert.deepEqual(tab_paths(), [A], 'B was the selected one');
		assert.deepEqual(app.intents.tab_close({}), { result: 'closed' });
		assert.deepEqual(tab_paths(), []);
	});

	test('`tab_move` moves by path; `tab_reopen_closed` brings back the last closed', () => {
		for (const path of [A, B, C])
			app.intents.tab_open({ tab: { kind: 'file', path }, permanent: true });
		// opened after the selected tab each time
		assert.deepEqual(tab_paths(), [A, B, C]);
		assert.deepEqual(
			app.intents.tab_move({ tab: { kind: 'file', path: C }, before: { kind: 'file', path: A } }),
			{ moved: true }
		);
		assert.deepEqual(tab_paths(), [C, A, B]);
		assert.deepEqual(app.intents.tab_move({ tab: { kind: 'file', path: C }, before: null }), {
			moved: true
		});
		assert.deepEqual(tab_paths(), [A, B, C]);
		assert.deepEqual(app.intents.tab_move({ tab: { kind: 'file', path: NONE }, before: null }), {
			moved: false
		});

		app.intents.tab_close({ tab: { kind: 'file', path: B } });
		assert.deepEqual(app.intents.tab_reopen_closed(), { tab: { kind: 'file', path: B } });
		assert.ok(tab_paths().includes(B));
		assert.strictEqual(app.diskfiles.selected_path, B);
		assert.deepEqual(app.intents.tab_reopen_closed(), { tab: null });
	});

	test('`tab_back` / `tab_forward` walk the files visited, as navigation', () => {
		app.intents.tab_open({ tab: { kind: 'file', path: A }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'file', path: B } });
		// the preview reused for another file is a step too
		app.intents.tab_open({ tab: { kind: 'file', path: C } });
		assert.deepEqual(app.intents.tab_back(), { tab: { kind: 'file', path: B } });
		assert.deepEqual(app.intents.tab_back(), { tab: { kind: 'file', path: A } });
		assert.deepEqual(app.intents.tab_back(), { tab: null });
		assert.deepEqual(app.intents.tab_forward(), { tab: { kind: 'file', path: B } });
		assert.strictEqual(app.diskfiles.selected_path, B);
		assert.deepEqual(
			app.recent_intents.entries
				.filter((e) => e.method.startsWith('tab_back'))
				.map((e) => e.history),
			['navigation', 'navigation', 'navigation']
		);
	});

	test('every tab intent refuses a group that is not there, recorded as failed', async () => {
		app.intents.tab_open({ tab: { kind: 'file', path: A }, permanent: true });
		const other = create_uuid();
		const tab = { kind: 'file', path: A } as const;
		const calls: Array<[string, () => unknown]> = [
			['tab_open', () => app.intents.tab_open({ tab: { kind: 'file', path: B }, group: other })],
			['tab_select', () => app.intents.tab_select({ tab, group: other })],
			['tab_pin', () => app.intents.tab_pin({ tab, group: other })],
			['tab_close', () => app.intents.tab_close({ tab, group: other })],
			['tab_move', () => app.intents.tab_move({ tab, before: null, group: other })],
			['tab_reopen_closed', () => app.intents.tab_reopen_closed({ group: other })],
			['tab_back', () => app.intents.tab_back({ group: other })],
			['tab_forward', () => app.intents.tab_forward({ group: other })]
		];
		for (const [method, call] of calls) {
			assert.throws(call, /no such editor group/, method);
			const entry = app.recent_intents.entries.at(-1);
			assert.ok(entry, method);
			assert.strictEqual(entry.method, method);
			assert.strictEqual(entry.outcome, 'failed', method);
		}
		const result = await app.intents.tab_close_resolve({ tab, group: other, choice: 'cancel' });
		assert.ok(!result.ok);
		assert.strictEqual(result.error.code, JSONRPC_ERROR_CODES.not_found);
		assert.deepEqual(tab_paths(), [A]);
	});

	test("an intent for the active group's id works", () => {
		const { active_group } = app.editor;
		const tab = { kind: 'file', path: A } as const;
		app.intents.tab_open({ tab, group: active_group.id, permanent: true });
		assert.deepEqual(tab_paths(), [A]);
		assert.deepEqual(app.intents.tab_select({ tab, group: active_group.id }), { found: true });
		assert.deepEqual(app.intents.tab_close({ tab, group: active_group.id }), {
			result: 'closed'
		});
		assert.deepEqual(tab_paths(), []);
	});

	test('`tab_back` returns the address it went back to', () => {
		const { active_group } = app.editor;
		app.intents.tab_open({ tab: { kind: 'file', path: A }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'file', path: B }, permanent: true });
		const result = app.intents.tab_back({ group: active_group.id });
		assert.deepEqual(result, { tab: { kind: 'file', path: A } });
	});

	test('each lands in the recent intents', () => {
		app.intents.tab_open({ tab: { kind: 'file', path: A } });
		app.intents.tab_pin({ tab: { kind: 'file', path: A } });
		app.intents.tab_close({ tab: { kind: 'file', path: A } });
		assert.deepEqual(
			app.recent_intents.entries.map((entry) => [entry.method, entry.history]),
			[
				['tab_open', 'navigation'],
				['tab_pin', 'layout'],
				['tab_close', 'layout']
			]
		);
	});
});
