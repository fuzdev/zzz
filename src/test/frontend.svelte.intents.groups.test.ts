// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath } from '#lib/diskfile_types.ts';
import type { EditorGroup } from '#lib/editor_group.svelte.ts';
import { EDITOR_GROUP_SIZE_MIN, normalize_group_sizes } from '#lib/workspace.svelte.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { install_fake_disk, seed_diskfile, type FakeDisk } from './diskfile_test_helpers.ts';

const SOURCE_DIR = '/w/';
const A = parse_or_throw(DiskfilePath, '/w/a.md');
const B = parse_or_throw(DiskfilePath, '/w/b.txt');
const C = parse_or_throw(DiskfilePath, '/w/c.txt');

let app: Frontend;
let disk: FakeDisk;

beforeEach(async () => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
	await disk.load(A, '# a\n');
	await disk.load(B, 'b');
	await disk.load(C, 'c');
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

const paths = (group: EditorGroup): Array<string> => group.ordered_tabs.map((t) => t.path!);

const open = (path: DiskfilePath, group?: EditorGroup): void => {
	app.intents.tab_open({ tab: { kind: 'file', path }, permanent: true, group: group?.id });
};

const sizes = (): Array<number> => app.workspace.groups.map((g) => g.size);

/** Splits the active group, returning the first group and the new one. */
const split = (): [EditorGroup, EditorGroup] => {
	const first = app.editor.active_group;
	const { group } = app.intents.group_split();
	const created = app.workspace.groups.find((g) => g.id === group);
	assert.ok(created);
	return [first, created];
};

describe('group_split', () => {
	test('a new group to the right shows the selected tab too, with its view state, and is active', () => {
		open(A);
		open(B);
		const first = app.editor.active_group;
		const b_tab = first.get({ kind: 'file', path: B });
		assert.ok(b_tab);
		b_tab.markdown_mode = 'source';
		b_tab.compare_base = 'disk';
		const [, created] = split();
		assert.deepEqual(app.workspace.groups, [first, created]);
		assert.deepEqual(paths(first), [A, B], 'the first keeps its tabs');
		assert.deepEqual(paths(created), [B]);
		const copy = created.selected_tab;
		assert.ok(copy);
		assert.notStrictEqual(copy, b_tab);
		assert.strictEqual(copy.markdown_mode, 'source');
		assert.strictEqual(copy.compare_base, 'disk');
		assert.strictEqual(created.preview_tab, undefined, 'a permanent tab');
		assert.strictEqual(app.editor.active_group, created);
		assert.deepEqual(sizes(), [0.5, 0.5]);
	});

	test('a named tab and a named group; a group with no such tab does not split', () => {
		open(A);
		open(B);
		const first = app.editor.active_group;
		const { group } = app.intents.group_split({ group: first.id, tab: { kind: 'file', path: A } });
		const second = app.workspace.groups[1]!;
		assert.strictEqual(second.id, group);
		assert.deepEqual(paths(second), [A]);
		app.intents.group_split({ group: first.id });
		assert.deepEqual(
			app.workspace.groups.map((g) => g.id),
			[first.id, app.workspace.groups[1]!.id, second.id],
			'right of the split group'
		);
		assert.deepEqual(sizes(), [0.25, 0.25, 0.5]);
		assert.deepEqual(
			app.intents.group_split({ group: first.id, tab: { kind: 'file', path: C } }),
			{ group: null },
			'no tab at the address'
		);
		const fresh = new Frontend();
		const empty = monkeypatch_zzz_for_tests(fresh);
		assert.deepEqual(empty.intents.group_split(), { group: null }, 'an empty group');
		assert.strictEqual(empty.workspace.groups.length, 1);
		empty.dispose();
	});

	test('a file shown in two groups is one cell: closing a tab asks about its draft only for the last', async () => {
		open(A);
		const a = seed_diskfile(app, A);
		assert.ok(a);
		app.diskfiles.get_editor_state(a).current_content = 'draft';
		const [first, second] = split();
		assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: A }, group: second.id }), {
			result: 'closed'
		});
		assert.strictEqual(app.diskfiles.get_editor_state(a).current_content, 'draft', 'kept');
		assert.deepEqual(app.workspace.groups, [first]);
		assert.deepEqual(app.intents.tab_close({ tab: { kind: 'file', path: A }, group: first.id }), {
			result: 'asking'
		});
		assert.strictEqual(first.pending_close_request?.tab.path, A);
		const result = await app.intents.tab_close_resolve({
			tab: { kind: 'file', path: A },
			group: first.id,
			choice: 'cancel'
		});
		assert.ok(result.ok);
		assert.strictEqual(app.diskfiles.get_editor_state(a).current_content, 'draft');
	});

	test('a group that is not there refuses', () => {
		assert.throws(() => app.intents.group_split({ group: create_uuid() }), /no such editor group/);
		assert.strictEqual(app.workspace.groups.length, 1);
	});
});

describe('a group closes with its last tab', () => {
	test('its share and reopen stack go to its left neighbor, which becomes active', () => {
		open(A);
		open(B);
		const [first, second] = split();
		open(C, second);
		app.intents.tab_close({ tab: { kind: 'file', path: B }, group: second.id });
		assert.deepEqual(app.workspace.groups, [first, second], 'one tab left');
		app.intents.tab_close({ tab: { kind: 'file', path: C }, group: second.id });
		assert.deepEqual(app.workspace.groups, [first]);
		assert.strictEqual(app.editor.active_group, first);
		assert.deepEqual(sizes(), [1]);
		assert.deepEqual(app.intents.tab_reopen_closed(), { tab: { kind: 'file', path: C } });
		assert.deepEqual(paths(first), [A, B, C], 'C came back where the first group reopens');
		app.intents.tab_close({ tab: { kind: 'file', path: C }, group: first.id });
		assert.deepEqual(app.intents.tab_reopen_closed(), { tab: { kind: 'file', path: C } });
	});

	test('the emptied group’s closed tabs go on top of its neighbor’s, the last closed reopening first', () => {
		open(A);
		open(B);
		open(C);
		const [first, second] = split(); // C in both
		open(A, second);
		app.intents.tab_close({ tab: { kind: 'file', path: B }, group: first.id });
		app.intents.tab_close({ tab: { kind: 'file', path: A }, group: second.id });
		app.intents.tab_close({ tab: { kind: 'file', path: C }, group: second.id });
		assert.deepEqual(app.workspace.groups, [first]);
		assert.deepEqual(app.intents.tab_reopen_closed(), { tab: { kind: 'file', path: B } });
		assert.deepEqual(
			app.intents.tab_reopen_closed(),
			{ tab: null },
			'A and C are open here: skipped and dropped'
		);
	});

	test('the first group closing gives its share to its right; the last group stays, empty', () => {
		open(A);
		const [first, second] = split();
		app.intents.group_focus({ group: first.id });
		app.intents.tab_close({ tab: { kind: 'file', path: A }, group: first.id });
		assert.deepEqual(app.workspace.groups, [second]);
		assert.strictEqual(app.editor.active_group, second);
		assert.deepEqual(sizes(), [1]);
		app.intents.tab_close({ tab: { kind: 'file', path: A } });
		assert.deepEqual(app.workspace.groups, [second], 'the only group stays');
		assert.strictEqual(second.items.size, 0);
	});

	test('a file deleted on disk empties and closes the group showing only it', () => {
		open(A);
		open(B);
		const [first] = split(); // B in both
		app.editor.remove_address({ kind: 'file', path: B });
		assert.deepEqual(app.workspace.groups, [first]);
		assert.deepEqual(paths(first), [A]);
	});
});

describe('tab_move between groups', () => {
	test('moves the tab with its view state in front of another, the target active', () => {
		open(A);
		open(B);
		const [first, second] = split(); // B in both
		app.intents.group_focus({ group: first.id });
		const a = first.get({ kind: 'file', path: A })!;
		a.markdown_mode = 'preview';
		const result = app.intents.tab_move({
			tab: { kind: 'file', path: A },
			group: first.id,
			to_group: second.id,
			before: { kind: 'file', path: B }
		});
		assert.deepEqual(result, { moved: true });
		assert.deepEqual(paths(first), [B]);
		assert.deepEqual(paths(second), [A, B]);
		assert.strictEqual(second.selected_tab?.path, A);
		assert.strictEqual(second.selected_tab?.markdown_mode, 'preview');
		assert.strictEqual(app.editor.active_group, second);
		assert.isFalse(
			first.recently_closed_tabs.some((t) => t.path === A),
			'a moved tab is still open: no reopen'
		);
		assert.isTrue(app.editor.has_file_tab(A));
	});

	test('onto a group showing the address selects that tab, and an emptied group closes', () => {
		open(A);
		const [first, second] = split(); // A in both
		open(B, second);
		const result = app.intents.tab_move({
			tab: { kind: 'file', path: A },
			group: first.id,
			to_group: second.id,
			before: null
		});
		assert.deepEqual(result, { moved: true });
		assert.deepEqual(app.workspace.groups, [second]);
		assert.deepEqual(paths(second), [A, B], 'the one there kept its place');
		assert.strictEqual(second.selected_tab?.path, A);
		assert.deepEqual(sizes(), [1]);
	});

	test('a missing tab, or a target group that is not there', () => {
		open(A);
		const [first] = split();
		assert.deepEqual(
			app.intents.tab_move({
				tab: { kind: 'file', path: C },
				group: first.id,
				to_group: app.workspace.groups[1]!.id,
				before: null
			}),
			{ moved: false }
		);
		assert.throws(
			() =>
				app.intents.tab_move({
					tab: { kind: 'file', path: A },
					group: first.id,
					to_group: create_uuid(),
					before: null
				}),
			/no such editor group/
		);
		assert.strictEqual(app.workspace.groups.length, 2);
	});
});

describe('group_focus', () => {
	test('by id or place; a place with no group is not found; both or neither refuse', () => {
		open(A);
		const [first, second] = split();
		assert.deepEqual(app.intents.group_focus({ index: 0 }), { found: true });
		assert.strictEqual(app.editor.active_group, first);
		assert.deepEqual(app.intents.group_focus({ group: second.id }), { found: true });
		assert.strictEqual(app.editor.active_group, second);
		assert.deepEqual(app.intents.group_focus({ index: 2 }), { found: false });
		assert.deepEqual(app.intents.group_focus({ group: create_uuid() }), { found: false });
		assert.strictEqual(app.editor.active_group, second);
		assert.throws(() => app.intents.group_focus({}), /a group or an index: exactly one/);
		assert.throws(
			() => app.intents.group_focus({ group: first.id, index: 0 }),
			/a group or an index: exactly one/
		);
		assert.throws(() => app.intents.group_focus({ index: -1 }));
		assert.throws(() => app.intents.group_focus({ index: 0.5 }));
	});

	test('tabs open in the active group', () => {
		open(A);
		const [first, second] = split();
		app.intents.group_focus({ group: first.id });
		app.intents.tab_open({ tab: { kind: 'file', path: B } });
		assert.deepEqual(paths(first), [A, B]);
		assert.deepEqual(paths(second), [A]);
	});
});

describe('group_resize', () => {
	test("sets the group's share, the right one taking the rest, clamped to the minimum", () => {
		open(A);
		split();
		split(); // [0.5, 0.25, 0.25]
		const [g0, g1, g2] = app.workspace.groups;
		assert.deepEqual(app.intents.group_resize({ group: g0!.id, size: 0.6 }), { size: 0.6 });
		assert.deepEqual(
			sizes().map((n) => +n.toFixed(6)),
			[0.6, 0.15, 0.25]
		);
		const { size } = app.intents.group_resize({ group: g0!.id, size: 0.99 });
		assert.ok(size !== null);
		assert.closeTo(size, 0.75 - EDITOR_GROUP_SIZE_MIN, 1e-9);
		assert.closeTo(g1!.size, EDITOR_GROUP_SIZE_MIN, 1e-9);
		assert.deepEqual(app.intents.group_resize({ group: g1!.id, size: 0 }), {
			size: EDITOR_GROUP_SIZE_MIN
		});
		assert.closeTo(
			sizes().reduce((a, b) => a + b),
			1,
			1e-9
		);
		assert.deepEqual(app.intents.group_resize({ group: g2!.id, size: 0.5 }), { size: null });
		assert.deepEqual(app.intents.group_resize({ group: create_uuid(), size: 0.5 }), {
			size: null
		});
	});
});

describe('normalize_group_sizes', () => {
	test('scales shares to sum to 1, an unusable share taking an even one first', () => {
		const groups = [{ size: 2 }, { size: 2 }];
		normalize_group_sizes(groups);
		assert.deepEqual(groups, [{ size: 0.5 }, { size: 0.5 }]);
		const bad = [{ size: 0 }, { size: Number.NaN }, { size: 1 / 3 }];
		normalize_group_sizes(bad);
		for (const g of bad) assert.closeTo(g.size, 1 / 3, 1e-9);
		const one = [{ size: 1 }];
		normalize_group_sizes(one);
		assert.deepEqual(one, [{ size: 1 }]);
	});
});

describe('the recent intents', () => {
	test('record the group intents as layout', () => {
		open(A);
		const [first] = split();
		app.intents.group_focus({ group: first.id });
		app.intents.group_resize({ group: first.id, size: 0.4 });
		assert.deepEqual(
			app.recent_intents.entries.slice(-3).map((entry) => [entry.method, entry.history]),
			[
				['group_split', 'layout'],
				['group_focus', 'layout'],
				['group_resize', 'layout']
			]
		);
	});
});
