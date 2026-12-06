// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, beforeEach, describe, assert } from 'vitest';
import { create_uuid, type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import {
	EDITOR_GROUP_CLOSED_MAX,
	EDITOR_GROUP_HISTORY_MAX,
	EditorGroup
} from '#lib/editor_group.svelte.ts';
import { EditorTab } from '#lib/editor_tab.svelte.ts';
import { DiskfilePath } from '#lib/diskfile_types.ts';
import { to_file_tab_address, to_tab_address_path } from '#lib/tab_address.ts';
import { Frontend } from '#lib/frontend.svelte.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';

// Test data
const TEST_PATH_1 = parse_or_throw(DiskfilePath, '/test/file1.ts');
const TEST_PATH_2 = parse_or_throw(DiskfilePath, '/test/file2.ts');
const TEST_PATH_3 = parse_or_throw(DiskfilePath, '/test/file3.ts');
const TEST_PATH_4 = parse_or_throw(DiskfilePath, '/test/file4.ts');
const TEST_PATH_5 = parse_or_throw(DiskfilePath, '/test/file5.ts');

describe('EditorGroup', () => {
	// Test suite
	let app: Frontend;
	let tabs: EditorGroup;

	beforeEach(() => {
		// Create a real Zzz instance for each test
		app = monkeypatch_zzz_for_tests(new Frontend());

		// Create a fresh tabs instance for each test
		tabs = new EditorGroup({
			app,
			json: {
				id: create_uuid()
			}
		});
	});

	describe('initialization', () => {
		test('creates empty tabs state', () => {
			assert.isNull(tabs.selected_tab_id);
			assert.isNull(tabs.preview_tab_id);
			assert.deepEqual(tabs.tab_order, []);
			assert.strictEqual(tabs.items.size, 0);
			assert.deepEqual(tabs.ordered_tabs, []);
			assert.ok(tabs.selected_tab === undefined);
			assert.ok(tabs.preview_tab === undefined);
			assert.isNull(tabs.selected_path);
			assert.deepEqual(tabs.recently_closed_tabs, []);
		});
	});

	describe('get and has', () => {
		test('find a tab by address, whether or not it is open', () => {
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));
			assert.strictEqual(tabs.get(to_file_tab_address(TEST_PATH_1)), tab);
			assert.isTrue(tabs.has(to_file_tab_address(TEST_PATH_1)));
			assert.isUndefined(tabs.get(to_file_tab_address(TEST_PATH_2)));
			assert.isFalse(tabs.has(to_file_tab_address(TEST_PATH_2)));
			assert.strictEqual(tabs.by_key.get(tab.key), tab);
		});
	});

	describe('JSON', () => {
		test('a tab round-trips its address through JSON', () => {
			const tab = new EditorTab({
				app,
				group: tabs,
				json: { address: to_file_tab_address(TEST_PATH_1) }
			});
			const json = tab.to_json();
			assert.deepEqual(json.address, to_file_tab_address(TEST_PATH_1));
			tab.dispose();

			const restored = new EditorTab({ app, group: tabs, json });
			assert.strictEqual(restored.id, json.id);
			assert.strictEqual(restored.path, TEST_PATH_1);
			assert.deepEqual(restored.to_json(), json);
		});
	});

	describe('tab creation', () => {
		test('preview creates a new preview tab', () => {
			const tab = tabs.preview(to_file_tab_address(TEST_PATH_1));

			assert.instanceOf(tab, EditorTab);
			assert.strictEqual(tab.path, TEST_PATH_1);
			assert.strictEqual(tabs.preview_tab_id, tab.id);
			assert.strictEqual(tabs.selected_tab_id, tab.id);
			assert.include(tabs.tab_order, tab.id);
			assert.strictEqual(tabs.items.size, 1);
		});

		test('preview reuses existing tab', () => {
			// First create a tab
			const tab1 = tabs.preview(to_file_tab_address(TEST_PATH_1));

			// Then preview the same file again
			const tab2 = tabs.preview(to_file_tab_address(TEST_PATH_1));

			// Should return the existing tab, not create a new one
			assert.strictEqual(tab2, tab1);
			assert.strictEqual(tabs.items.size, 1);
		});

		test('preview reuses existing preview tab for new file', () => {
			// Create a preview tab
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_1));

			// Then preview a different file
			const result = tabs.preview(to_file_tab_address(TEST_PATH_2));

			// Should reuse the same preview tab but update its content
			assert.strictEqual(result, preview_tab);
			assert.strictEqual(tabs.preview_tab_id, preview_tab.id);
			assert.strictEqual(preview_tab.path, TEST_PATH_2);
			assert.strictEqual(tabs.items.size, 1);
		});

		test('open creates a permanent tab', () => {
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));

			assert.instanceOf(tab, EditorTab);
			assert.strictEqual(tab.path, TEST_PATH_1);
			assert.ok(!tab.is_preview);
			assert.isNull(tabs.preview_tab_id);
			assert.strictEqual(tabs.selected_tab_id, tab.id);
			assert.include(tabs.tab_order, tab.id);
		});

		test('open reuses existing tab', () => {
			// First create a tab
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));

			// Then open the same file again
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_1));

			// Should return the existing tab, not create a new one
			assert.strictEqual(tab2, tab1);
			assert.strictEqual(tabs.items.size, 1);
		});

		test('open promotes preview tab to permanent', () => {
			// Create a preview tab
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_1));

			// Then open the same file
			const permanent_tab = tabs.open(to_file_tab_address(TEST_PATH_1));

			// Should use the same tab but make it permanent
			assert.strictEqual(permanent_tab, preview_tab);
			assert.isNull(tabs.preview_tab_id);
			assert.strictEqual(tabs.items.size, 1);
		});

		test('open repurposes existing preview tab', () => {
			// Create a preview tab
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_1));

			// Then open a different file
			const permanent_tab = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Should repurpose the preview tab
			assert.strictEqual(permanent_tab, preview_tab);
			assert.strictEqual(permanent_tab.path, TEST_PATH_2);
			assert.isNull(tabs.preview_tab_id);
			assert.strictEqual(tabs.items.size, 1);
		});

		test('open replaces preview tab resulting in 2 tabs total', () => {
			// Create a permanent tab first
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			assert.strictEqual(tabs.items.size, 1);
			assert.isNull(tabs.preview_tab_id);

			// Create a preview tab for a different file
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_2));
			assert.strictEqual(tabs.items.size, 2);
			assert.strictEqual(tabs.preview_tab_id, preview_tab.id);
			assert.ok(preview_tab.is_preview);

			// Open a third file, which should repurpose the preview tab
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Verify the preview tab was repurposed, not creating a third tab
			assert.strictEqual(tabs.items.size, 2);
			assert.strictEqual(tab3, preview_tab); // Should be the same tab object
			assert.strictEqual(tab3.path, TEST_PATH_3); // But with the new diskfile id
			assert.isNull(tabs.preview_tab_id); // No preview tab now

			// Verify tab ids are different
			assert.notStrictEqual(tab1.id, tab3.id);

			// Verify tabs have the right content
			assert.strictEqual(tab1.path, TEST_PATH_1);
			assert.strictEqual(tab3.path, TEST_PATH_3);
		});
	});

	describe('tab positioning', () => {
		test('preview positions tab after selected tab', () => {
			// Create two permanent tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Select the first tab
			tabs.select_tab(tab1.id);

			// Create a preview tab
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_3));

			// Verify the order: tab1, preview_tab, tab2
			assert.strictEqual(tabs.tab_order[0]!, tab1.id);
			assert.strictEqual(tabs.tab_order[1]!, preview_tab.id);
			assert.strictEqual(tabs.tab_order[2]!, tab2.id);
		});

		test('positioning with additional preview tabs', () => {
			// Create two permanent tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Select tab1
			tabs.select_tab(tab1.id);

			// Create a preview tab
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_3));

			// Expected order: tab1, preview, tab2
			assert.strictEqual(tabs.tab_order[0]!, tab1.id);
			assert.strictEqual(tabs.tab_order[1]!, preview.id);
			assert.strictEqual(tabs.tab_order[2]!, tab2.id);

			// Select tab2 and create another preview (reusing the existing one)
			tabs.select_tab(tab2.id);
			const preview2 = tabs.preview(to_file_tab_address(TEST_PATH_4));

			// The preview tab should move after tab2
			assert.strictEqual(tabs.tab_order[0]!, tab1.id);
			assert.strictEqual(tabs.tab_order[1]!, tab2.id);
			assert.strictEqual(tabs.tab_order[2]!, preview.id);
			assert.strictEqual(preview2, preview); // Same tab instance
			assert.strictEqual(preview2.path, TEST_PATH_4);
		});

		test('preview tab positioning bug fix - selecting existing preview should not reorder', () => {
			// This test specifically reproduces and verifies the fix for the bug where:
			// 1. Open 2 permanent tabs
			// 2. Select first tab and preview a 3rd file
			// 3. Click between tabs - preview tab should NOT move

			// Create two permanent tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Select the first tab
			tabs.select_tab(tab1.id);

			// Preview a third file
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_3));

			// Order should be: tab1, preview_tab, tab2
			assert.deepEqual(tabs.tab_order, [tab1.id, preview_tab.id, tab2.id]);

			// Select tab2
			tabs.select_tab(tab2.id);

			// Select the preview tab again
			tabs.select_tab(preview_tab.id);

			// Order should NOT change - the preview tab should stay in its position
			assert.deepEqual(tabs.tab_order, [tab1.id, preview_tab.id, tab2.id]);

			// Select tab1 again
			tabs.select_tab(tab1.id);

			// Select preview tab again
			tabs.select_tab(preview_tab.id);

			// Order should still not change
			assert.deepEqual(tabs.tab_order, [tab1.id, preview_tab.id, tab2.id]);
		});

		test('preview tab repositioning only happens when content changes', () => {
			// Create permanent tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Select tab1 and create a preview
			tabs.select_tab(tab1.id);
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_4));

			// Order: tab1, preview, tab2, tab3
			assert.deepEqual(tabs.tab_order, [tab1.id, preview.id, tab2.id, tab3.id]);

			// Select tab3
			tabs.select_tab(tab3.id);

			// Preview the same file - should NOT reposition
			tabs.preview(to_file_tab_address(TEST_PATH_4));
			assert.deepEqual(tabs.tab_order, [tab1.id, preview.id, tab2.id, tab3.id]);

			tabs.preview(to_file_tab_address(TEST_PATH_5));
			assert.deepEqual(tabs.tab_order, [tab1.id, preview.id, tab2.id, tab3.id]);
		});

		test('move_tab moves a tab in front of another, or to the end', () => {
			// Create three tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Initial order
			assert.deepEqual(tabs.tab_order, [tab1.id, tab2.id, tab3.id]);

			// to the end
			assert.ok(tabs.move_tab(to_file_tab_address(TEST_PATH_1), null));

			// New order should be: tab2, tab3, tab1
			assert.deepEqual(tabs.tab_order, [tab2.id, tab3.id, tab1.id]);

			// ordered_tabs should reflect the new order
			assert.strictEqual(tabs.ordered_tabs[0]!.id, tab2.id);
			assert.strictEqual(tabs.ordered_tabs[1]!.id, tab3.id);
			assert.strictEqual(tabs.ordered_tabs[2]!.id, tab1.id);

			// in front of another
			assert.ok(tabs.move_tab(to_file_tab_address(TEST_PATH_1), to_file_tab_address(TEST_PATH_3)));
			assert.deepEqual(tabs.tab_order, [tab2.id, tab1.id, tab3.id]);
			// already there, onto itself, or an unknown tab: nothing moves
			assert.ok(!tabs.move_tab(to_file_tab_address(TEST_PATH_1), to_file_tab_address(TEST_PATH_3)));
			assert.ok(!tabs.move_tab(to_file_tab_address(TEST_PATH_1), to_file_tab_address(TEST_PATH_1)));
			assert.ok(
				!tabs.move_tab(
					to_file_tab_address(TEST_PATH_1),
					to_file_tab_address(parse_or_throw(DiskfilePath, '/test/none.ts'))
				)
			);
			assert.ok(
				!tabs.move_tab(to_file_tab_address(parse_or_throw(DiskfilePath, '/test/none.ts')), null)
			);
			assert.deepEqual(tabs.tab_order, [tab2.id, tab1.id, tab3.id]);
		});

		test('move_tab compares against the visible order, not a lagging `tab_order`', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			// a tab missing from `tab_order` shows last
			tabs.tab_order = [tab1.id];
			assert.deepEqual(
				tabs.ordered_tabs.map((t) => t.id),
				[tab1.id, tab2.id]
			);
			// already last in view: nothing moves, nothing is written
			assert.ok(!tabs.move_tab(to_file_tab_address(TEST_PATH_2), null));
			assert.deepEqual(tabs.tab_order, [tab1.id]);
			assert.ok(tabs.move_tab(to_file_tab_address(TEST_PATH_2), to_file_tab_address(TEST_PATH_1)));
			assert.deepEqual(tabs.tab_order, [tab2.id, tab1.id]);
		});
	});

	describe('tab selection', () => {
		test('select_tab updates selected_tab_id', () => {
			// Create tabs
			tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Select the second tab
			tabs.select_tab(tab2.id);

			assert.strictEqual(tabs.selected_tab_id, tab2.id);
			assert.strictEqual(tabs.selected_tab, tab2);
			assert.ok(tabs.selected_tab?.is_selected);
			assert.strictEqual(tabs.selected_path, tab2.path);
		});
	});

	describe('tab closing', () => {
		test('close_tab removes a tab', () => {
			// Create a tab
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));

			// Close it
			tabs.close_tab(tab.id);

			assert.strictEqual(tabs.items.size, 0);
			assert.notInclude(tabs.tab_order, tab.id);
			assert.isNull(tabs.selected_tab_id);
			assert.strictEqual(tabs.recently_closed_tabs.length, 1);
			assert.strictEqual(tabs.recently_closed_tabs[0]!.id, tab.id);
		});

		test('close_tab with multiple tabs selects the most recently opened tab', () => {
			// Create tabs
			tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			assert.strictEqual(tabs.items.size, 3);

			// Select and close the middle tab
			tabs.select_tab(tab2.id);
			tabs.close_tab(tab2.id);

			assert.strictEqual(tabs.items.size, 2);
			assert.strictEqual(tabs.selected_tab_id, tab3.id); // Should select the most recently opened (tab3)
			assert.strictEqual(tabs.recently_closed_tabs.length, 1);
			assert.strictEqual(tabs.recently_closed_tabs[0]!.id, tab2.id);
		});

		test('close_tab does nothing for non-existent tab', () => {
			// Create a tab
			tabs.open(to_file_tab_address(TEST_PATH_1));

			// Initial state
			const initial_size = tabs.items.size;
			const initial_selected = tabs.selected_tab_id;

			// Close non-existent tab
			tabs.close_tab(create_uuid());

			// State should be unchanged
			assert.strictEqual(tabs.items.size, initial_size);
			assert.strictEqual(tabs.selected_tab_id, initial_selected);
			assert.strictEqual(tabs.recently_closed_tabs.length, 0);
		});

		test('close_tab clears preview_tab_id if closing preview tab', () => {
			// Create a preview tab
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_1));

			// Close it
			tabs.close_tab(preview_tab.id);

			assert.isNull(tabs.preview_tab_id);
		});

		test('close_tab selects next tab when available', () => {
			// Create three tabs
			tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Select the middle tab
			tabs.select_tab(tab2.id);

			// Close the middle tab
			tabs.close_tab(tab2.id);

			// Should select the tab that was after it (tab3)
			assert.strictEqual(tabs.selected_tab_id, tab3.id);
		});

		test('close_tab selects previous tab when closing last tab', () => {
			// Create two tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Select the last tab
			tabs.select_tab(tab2.id);

			// Close the last tab
			tabs.close_tab(tab2.id);

			// Should select the previous tab
			assert.strictEqual(tabs.selected_tab_id, tab1.id);
		});

		test('close_all_tabs clears all tabs and state', () => {
			// Create a permanent tab first
			tabs.open(to_file_tab_address(TEST_PATH_1));

			// Create a preview tab
			tabs.preview(to_file_tab_address(TEST_PATH_2));

			// Make the preview tab permanent first - this prevents it from being reused
			tabs.promote_preview_to_permanent();

			// Now create another tab - this will be a new one since there's no preview tab to reuse
			const permanent = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Initial state - verify we have 3 tabs before closing
			assert.strictEqual(tabs.items.size, 3);
			assert.strictEqual(tabs.tab_order.length, 3);
			assert.isNull(tabs.preview_tab_id); // No preview tab now since last one is permanent
			assert.strictEqual(tabs.selected_tab_id, permanent.id);

			// Close all
			tabs.close_all_tabs();

			// All state should be cleared
			assert.strictEqual(tabs.items.size, 0);
			assert.strictEqual(tabs.tab_order.length, 0);
			assert.isNull(tabs.preview_tab_id);
			assert.isNull(tabs.selected_tab_id);
			assert.strictEqual(tabs.recently_closed_tabs.length, 3);
		});
	});

	describe('close_all_tabs and the reopen stack', () => {
		test('keeps the tabs closed before it, below the ones it closed', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.close_tab(tab1.id);

			tabs.close_all_tabs();

			assert.strictEqual(tabs.reopen_last_closed_tab()?.path, TEST_PATH_2);
			assert.strictEqual(tabs.reopen_last_closed_tab()?.path, TEST_PATH_1);
			assert.isNull(tabs.reopen_last_closed_tab());
		});

		test('reopening one by one restores the closed tabs in order', () => {
			for (const id of [TEST_PATH_1, TEST_PATH_2, TEST_PATH_3]) {
				tabs.open(to_file_tab_address(id));
			}

			tabs.close_all_tabs();
			while (tabs.reopen_last_closed_tab());

			assert.deepEqual(
				tabs.ordered_tabs.map((t) => t.path),
				[TEST_PATH_1, TEST_PATH_2, TEST_PATH_3]
			);
		});
	});

	describe('closed-tab memory is bounded', () => {
		test('closing many tabs keeps only the most recent', () => {
			let last_tab_id: Uuid | null = null;
			for (let i = 0; i < EDITOR_GROUP_CLOSED_MAX * 3; i++) {
				const tab = tabs.open(to_file_tab_address(TEST_PATH_1));
				tabs.close_tab(tab.id);
				last_tab_id = tab.id;
			}

			assert.strictEqual(tabs.recently_closed_tabs.length, EDITOR_GROUP_CLOSED_MAX);
			// the newest are the ones kept
			assert.strictEqual(tabs.recently_closed_tabs.at(-1)?.id, last_tab_id);
		});

		test('close_all_tabs stays within the bound', () => {
			const ids = [TEST_PATH_1, TEST_PATH_2, TEST_PATH_3];
			for (let i = 0; i < EDITOR_GROUP_CLOSED_MAX; i++) {
				const tab = tabs.open(to_file_tab_address(ids[i % ids.length]!));
				tabs.close_tab(tab.id);
			}
			for (const id of ids) tabs.open(to_file_tab_address(id));

			tabs.close_all_tabs();

			assert.isAtMost(tabs.recently_closed_tabs.length, EDITOR_GROUP_CLOSED_MAX);
		});
	});

	describe('removing a diskfile', () => {
		test('closes its tab and forgets it for reopening', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.close_tab(tab1.id);
			tabs.open(to_file_tab_address(TEST_PATH_1));
			assert.strictEqual(tabs.items.size, 2);

			tabs.remove_address(to_file_tab_address(TEST_PATH_1));

			assert.strictEqual(tabs.items.size, 1);
			assert.deepEqual(tabs.tab_order, [tab2.id]);
			assert.strictEqual(tabs.selected_tab_id, tab2.id);
			assert.ok(tabs.recently_closed_tabs.every((t) => t.path !== TEST_PATH_1));
			assert.notInclude(tabs.back.map(to_tab_address_path), TEST_PATH_1);
			assert.notInclude(tabs.forward.map(to_tab_address_path), TEST_PATH_1);
			assert.isFalse(tabs.recent_tab_ids.includes(tab1.id));
		});

		test('clears the preview tab when it pointed at the removed diskfile', () => {
			tabs.open(to_file_tab_address(TEST_PATH_1));
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_2));
			assert.strictEqual(tabs.preview_tab_id, preview.id);

			tabs.remove_address(to_file_tab_address(TEST_PATH_2));

			assert.isNull(tabs.preview_tab_id);
			assert.strictEqual(tabs.selected_path, TEST_PATH_1);
		});

		test('is a no-op for a diskfile without tabs', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.remove_address(to_file_tab_address(TEST_PATH_3));
			assert.strictEqual(tabs.items.size, 1);
			assert.strictEqual(tabs.selected_tab_id, tab1.id);
		});
	});

	describe('tab promotion', () => {
		test('promote_preview_to_permanent converts preview to permanent', () => {
			// Create a preview tab
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_1));

			assert.strictEqual(tabs.preview_tab_id, preview_tab.id);
			assert.ok(preview_tab.is_preview);

			// Promote it
			const result = tabs.promote_preview_to_permanent();

			assert.ok(result);
			assert.isNull(tabs.preview_tab_id);
			assert.ok(!preview_tab.is_preview);
		});

		test('promote_preview_to_permanent returns false if no preview tab', () => {
			// Create a permanent tab
			tabs.open(to_file_tab_address(TEST_PATH_1));

			// Try to promote
			const result = tabs.promote_preview_to_permanent();

			assert.ok(!result);
		});

		test('open_tab makes a preview tab permanent', () => {
			// Create a preview tab
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_1));

			assert.strictEqual(tabs.preview_tab_id, preview_tab.id);

			// Make it permanent
			tabs.open_tab(preview_tab.id);

			assert.isNull(tabs.preview_tab_id);
		});

		test('open_tab selects the tab it promotes', () => {
			const other = tabs.open(to_file_tab_address(TEST_PATH_2));
			const preview_tab = tabs.preview(to_file_tab_address(TEST_PATH_1));
			tabs.select_tab(other.id);

			tabs.open_tab(preview_tab.id);

			assert.isNull(tabs.preview_tab_id);
			assert.strictEqual(tabs.selected_tab_id, preview_tab.id);
			assert.strictEqual(tabs.recent_tab_ids[0], preview_tab.id);
		});

		test('open_tab ignores an unknown tab', () => {
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));

			tabs.open_tab(create_uuid());

			assert.strictEqual(tabs.selected_tab_id, tab.id);
		});

		test('open_tab does nothing for permanent tab', () => {
			// Create a permanent tab
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));

			// Initial state
			assert.isNull(tabs.preview_tab_id);

			// Try to make it permanent again
			tabs.open_tab(tab.id);

			// State should be unchanged
			assert.isNull(tabs.preview_tab_id);
		});
	});

	describe('tab reopening', () => {
		test('reopen_last_closed_tab reopens the most recently closed tab', () => {
			// Create and close tabs in sequence
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			tabs.close_tab(tab1.id);
			tabs.close_tab(tab2.id);

			// Reopen the last closed (tab2)
			tabs.reopen_last_closed_tab();

			assert.strictEqual(tabs.items.size, 1);
			assert.strictEqual(tabs.items.by_id.values().next().value?.path, TEST_PATH_2);
			assert.strictEqual(tabs.recently_closed_tabs.length, 1);
		});

		test('reopen_last_closed_tab does nothing if no closed tabs', () => {
			// Initial state
			assert.strictEqual(tabs.recently_closed_tabs.length, 0);
			assert.strictEqual(tabs.items.size, 0);

			// Try to reopen
			tabs.reopen_last_closed_tab();

			// State should be unchanged
			assert.strictEqual(tabs.recently_closed_tabs.length, 0);
			assert.strictEqual(tabs.items.size, 0);
		});

		test('reopen_last_closed_tab restores selection state', () => {
			// Create and select a tab
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.select_tab(tab.id);

			// Close it
			tabs.close_tab(tab.id);

			// Initial state after closing
			assert.isNull(tabs.selected_tab_id);

			// Reopen it
			tabs.reopen_last_closed_tab();

			// Tab should be reopened and selected
			assert.notStrictEqual(tabs.selected_tab_id, null);
			assert.strictEqual(tabs.items.size, 1);
		});

		test('reopen_last_closed_tab maintains proper tab order', () => {
			// Create three tabs in order
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Remember the original order
			const original_order = [...tabs.tab_order];
			assert.deepEqual(original_order, [tab1.id, tab2.id, tab3.id]);

			// Close the middle tab
			tabs.close_tab(tab2.id);

			// Make sure it's gone
			assert.ok(!tabs.items.by_id.has(tab2.id));
			assert.notInclude(tabs.tab_order, tab2.id);

			// Verify the new order is tab1, tab3
			assert.deepEqual(tabs.tab_order, [tab1.id, tab3.id]);

			// Reopen the tab
			tabs.reopen_last_closed_tab();

			// Verify it was added at the end of the tab order
			const reopened_tab_id = tabs.selected_tab_id;
			assert.include(tabs.tab_order, reopened_tab_id);
			assert.strictEqual(tabs.tab_order[tabs.tab_order.length - 1], reopened_tab_id);
		});
	});

	describe('one tab per file', () => {
		test('no sequence of opens, previews, closes, reopens, and navigation duplicates a tab', () => {
			const ids = [TEST_PATH_1, TEST_PATH_2, TEST_PATH_3];
			const closed_tab_ids: Array<Uuid> = [];
			const assert_one_tab_per_file = (step: string) => {
				const paths = tabs.items.values.map((t) => t.path);
				assert.strictEqual(new Set(paths).size, paths.length, step);
				assert.strictEqual(tabs.by_path.size, tabs.items.size, step);
			};
			for (let round = 0; round < 3; round++) {
				for (const id of ids) {
					tabs.preview(to_file_tab_address(id));
					assert_one_tab_per_file(`preview ${round}`);
					tabs.open(to_file_tab_address(id));
					assert_one_tab_per_file(`open ${round}`);
				}
				const first = tabs.ordered_tabs[0];
				assert.ok(first);
				closed_tab_ids.push(first.id);
				tabs.close_tab(first.id);
				assert_one_tab_per_file(`close ${round}`);
				tabs.open(first.address);
				tabs.reopen_last_closed_tab();
				assert_one_tab_per_file(`reopen ${round}`);
				for (let i = 0; i < closed_tab_ids.length; i++) tabs.go_back();
				tabs.go_forward();
				assert_one_tab_per_file(`navigate ${round}`);
				tabs.close_all_tabs();
				tabs.reopen_last_closed_tab();
				tabs.reopen_last_closed_tab();
				assert_one_tab_per_file(`close all + reopen ${round}`);
			}
		});
	});

	describe('reopening a file that is open again', () => {
		test('skips it and reopens the next closed file, never duplicating a tab', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.open(to_file_tab_address(TEST_PATH_3));
			tabs.close_tab(tab1.id);
			tabs.close_tab(tab2.id);
			const reopened_2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			const reopened = tabs.reopen_last_closed_tab();

			assert.ok(reopened);
			assert.strictEqual(reopened.path, TEST_PATH_1);
			assert.strictEqual(tabs.selected_tab_id, reopened.id);
			assert.strictEqual(tabs.items.size, 3);
			assert.strictEqual(tabs.items.values.filter((t) => t.path === TEST_PATH_2).length, 1);
			assert.strictEqual(tabs.by_path.get(TEST_PATH_2), reopened_2);
			assert.deepEqual(tabs.recently_closed_tabs, [], 'the skipped entry is dropped');
		});

		test('does nothing when every closed file is open again', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.close_tab(tab1.id);
			tabs.preview(to_file_tab_address(TEST_PATH_1)); // open again, as a preview
			const selected = tabs.selected_tab_id;

			assert.isNull(tabs.reopen_last_closed_tab());

			assert.strictEqual(tabs.items.size, 2);
			assert.strictEqual(tabs.selected_tab_id, selected);
			assert.deepEqual(tabs.recently_closed_tabs, []);
		});

		test('a closed preview reopens as a permanent tab', () => {
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_1));
			tabs.close_tab(preview.id);

			const reopened = tabs.reopen_last_closed_tab();

			assert.ok(reopened);
			assert.isNull(tabs.preview_tab_id);
		});
	});

	describe('tab history', () => {
		test('tracks tab access history when selecting tabs', () => {
			// Create three tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Initial history should have tab3 (most recently opened)
			assert.strictEqual(tabs.recent_tabs[0]!.id, tab3.id);

			// Select tab1, should move to front of history
			tabs.select_tab(tab1.id);
			assert.strictEqual(tabs.recent_tabs[0]!.id, tab1.id);

			// Select tab2, should move to front of history
			tabs.select_tab(tab2.id);
			assert.strictEqual(tabs.recent_tabs[0]!.id, tab2.id);
			assert.strictEqual(tabs.recent_tabs[1]!.id, tab1.id);
			assert.strictEqual(tabs.recent_tabs[2]!.id, tab3.id);
		});

		test('maintains history when reopening tabs', () => {
			// Create and close a tab
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.close_tab(tab.id);

			// Reopen the tab
			tabs.reopen_last_closed_tab();

			// Verify the reopened tab is in history
			assert.strictEqual(tabs.recent_tabs.length, 1);
			assert.strictEqual(tabs.recent_tabs[0]!.id, tabs.selected_tab_id);
		});

		test('limits history to max size', () => {
			tabs.max_tab_history = 3;

			// Create more tabs than the max history size
			for (let i = 0; i < 5; i++) {
				tabs.open(to_file_tab_address(parse_or_throw(DiskfilePath, `/test/history${i}.ts`)));
			}

			// Verify history is limited to max size
			assert.strictEqual(tabs.recent_tabs.length, 3);
		});

		test('removes closed tabs from history', () => {
			// Create two tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Verify both tabs are in history through their ids
			assert.include(tabs.recent_tab_ids, tab1.id);
			assert.include(tabs.recent_tab_ids, tab2.id);

			// Close tab1
			tabs.close_tab(tab1.id);

			// Verify tab1 is removed from history
			assert.notInclude(tabs.recent_tab_ids, tab1.id);
			assert.include(tabs.recent_tab_ids, tab2.id);
		});

		test('clears history when closing all tabs', () => {
			// Create some tabs
			tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));

			// Verify history is not empty
			assert.ok(tabs.recent_tabs.length > 0);

			// Close all tabs
			tabs.close_all_tabs();

			// Verify history is cleared
			assert.deepEqual(tabs.recent_tabs, []);
		});
	});

	describe('tab selection with history', () => {
		test('selects most recently used tab when closing current tab', () => {
			// Create tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Build history: select tabs in a specific order
			tabs.select_tab(tab1.id); // History: tab1, tab3, tab2
			tabs.select_tab(tab2.id); // History: tab2, tab1, tab3
			tabs.select_tab(tab3.id); // History: tab3, tab2, tab1
			tabs.select_tab(tab1.id); // History: tab1, tab3, tab2

			// Now close the selected tab (tab1)
			tabs.close_tab(tab1.id);

			// The most recently used tab (tab3) should be selected
			assert.strictEqual(tabs.selected_tab_id, tab3.id);
		});

		test('falls back to next tab when no history available', () => {
			// Create tabs but manipulate history to be empty
			tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Clear history
			tabs.recent_tab_ids = [];

			// Select the middle tab
			tabs.select_tab(tab2.id);

			// Clear history again (since select_tab would have added to it)
			tabs.recent_tab_ids = [];

			// Close the selected tab
			tabs.close_tab(tab2.id);

			// Should fall back to the next tab (tab3)
			assert.strictEqual(tabs.selected_tab_id, tab3.id);
		});

		test('selecting a non-existent tab in history is handled gracefully', () => {
			// Create and select tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.select_tab(tab1.id);
			tabs.select_tab(tab2.id);

			// Close the selected tab
			tabs.close_tab(tab2.id);

			// Should select tab1 since it's the only one left
			assert.strictEqual(tabs.selected_tab_id, tab1.id);
		});

		test('find_most_recent_tab correctly finds valid tabs', () => {
			// Create some tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Select them both to build history
			tabs.select_tab(tab1.id);
			tabs.select_tab(tab2.id);

			// Find most recent excluding tab2
			const result = tabs.find_most_recent_tab(tab2.id);

			// Should return tab1
			assert.strictEqual(result, tab1.id);
		});

		test('tab history preserves references after tab modifications', () => {
			// Create tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Build history
			tabs.select_tab(tab1.id);
			tabs.select_tab(tab2.id);

			// Verify initial history state
			assert.strictEqual(tabs.recent_tabs[0]!.id, tab2.id);
			assert.strictEqual(tabs.recent_tabs[1]!.id, tab1.id);

			// Store tabs for reference before closing
			const tab1_path = tab1.path;

			// Close tab2
			tabs.close_tab(tab2.id);

			// Check history - tab1 should still be accessible
			assert.strictEqual(tabs.recent_tabs[0]!.id, tab1.id);
			assert.strictEqual(tabs.recent_tabs[0]!.path, tab1_path);
		});
	});

	describe('move_path', () => {
		test('a renamed file keeps its tab, place, selection, and history under the new path', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_3));
			const tab2 = tabs.preview(to_file_tab_address(TEST_PATH_2));
			tabs.select_tab(tab1.id);
			assert.ok(app.diskfiles.is_acquired(TEST_PATH_1));
			const order = [...tabs.tab_order];

			tabs.move_path(TEST_PATH_1, TEST_PATH_4);

			assert.strictEqual(tab1.path, TEST_PATH_4);
			assert.strictEqual(tabs.by_path.get(TEST_PATH_4), tab1);
			assert.isFalse(tabs.by_path.has(TEST_PATH_1));
			assert.deepEqual(tabs.tab_order, order, 'its place');
			assert.strictEqual(tabs.selected_tab_id, tab1.id);
			assert.strictEqual(tabs.selected_path, TEST_PATH_4);
			assert.ok(app.diskfiles.is_acquired(TEST_PATH_4), 'the hold moved');
			assert.isFalse(app.diskfiles.is_acquired(TEST_PATH_1));

			// a moved preview stays the preview
			tabs.move_path(TEST_PATH_2, TEST_PATH_5);
			assert.strictEqual(tabs.preview_tab_id, tab2.id);
			assert.strictEqual(tab2.path, TEST_PATH_5);

			// the history names the new path, and stepping doesn't push the old one back
			assert.deepEqual(tabs.back.map(to_tab_address_path), [TEST_PATH_5, TEST_PATH_3, TEST_PATH_4]);
			assert.deepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_5));
			assert.include(tabs.forward.map(to_tab_address_path), TEST_PATH_4);
			assert.notInclude(
				[...tabs.back.map(to_tab_address_path), ...tabs.forward.map(to_tab_address_path)],
				TEST_PATH_1
			);
		});

		test('a closed tab of a renamed file reopens at the new path', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.close_tab(tab1.id);

			tabs.move_path(TEST_PATH_1, TEST_PATH_4);

			assert.strictEqual(tabs.reopen_last_closed_tab()?.path, TEST_PATH_4);
			assert.notInclude(tabs.back.map(to_tab_address_path), TEST_PATH_1);
		});

		test('a path with no tab moves only its history', () => {
			tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.close_tab(tabs.by_path.get(TEST_PATH_1)!.id);
			tabs.recently_closed_tabs = [];

			tabs.move_path(TEST_PATH_1, TEST_PATH_4);

			assert.deepEqual(tabs.back.map(to_tab_address_path), [TEST_PATH_4]);
			assert.isFalse(tabs.by_path.has(TEST_PATH_4));
		});
	});

	describe('back and forward', () => {
		test('go back and forward through the files the selection visited', () => {
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.open(to_file_tab_address(TEST_PATH_3));
			assert.deepEqual(tabs.back.map(to_tab_address_path), [TEST_PATH_2, TEST_PATH_1]);

			assert.deepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_2));
			assert.strictEqual(tabs.selected_tab_id, tab2.id);
			assert.deepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_1));
			assert.strictEqual(tabs.selected_tab_id, tab1.id);
			assert.isNull(tabs.go_back());
			assert.deepEqual(tabs.forward.map(to_tab_address_path), [TEST_PATH_2, TEST_PATH_3]);

			assert.deepEqual(tabs.go_forward(), to_file_tab_address(TEST_PATH_2));
			// selecting something new clears forward, as in a browser
			tabs.select_tab(tab1.id);
			assert.deepEqual(tabs.forward.map(to_tab_address_path), []);
			assert.isNull(tabs.go_forward());
			assert.strictEqual(tabs.items.size, 3, 'no tab was made or closed');
		});

		test('going back to a file whose tab closed previews it', () => {
			const tab = tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.close_tab(tab.id);
			assert.deepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_1));
			assert.strictEqual(tabs.selected_path, TEST_PATH_1);
			assert.strictEqual(tabs.preview_tab?.path, TEST_PATH_1);
		});

		test('a preview tab reused for another file counts as a move', () => {
			tabs.preview(to_file_tab_address(TEST_PATH_1));
			tabs.preview(to_file_tab_address(TEST_PATH_2));
			assert.strictEqual(tabs.items.size, 1);
			assert.deepEqual(tabs.back.map(to_tab_address_path), [TEST_PATH_1]);
			assert.deepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_1));
			assert.strictEqual(tabs.selected_path, TEST_PATH_1);
		});

		test('the history survives closing all tabs', () => {
			tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.close_all_tabs();
			tabs.open(to_file_tab_address(TEST_PATH_3));
			assert.deepEqual(tabs.back.map(to_tab_address_path), [TEST_PATH_2, TEST_PATH_1]);
			assert.deepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_2));
		});

		test('entries left equal to the current file after a removal are dropped, not stuck', () => {
			tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.open(to_file_tab_address(TEST_PATH_3));
			tabs.remove_address(to_file_tab_address(TEST_PATH_2));
			assert.deepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_1));
			assert.isNull(tabs.go_back());
			assert.deepEqual(tabs.back.map(to_tab_address_path), []);
		});

		test('is bounded, and forgets a removed file', () => {
			for (let i = 0; i < EDITOR_GROUP_HISTORY_MAX + 10; i++) {
				tabs.preview(to_file_tab_address(parse_or_throw(DiskfilePath, `/test/h${i}.ts`)));
			}
			assert.strictEqual(tabs.back.map(to_tab_address_path).length, EDITOR_GROUP_HISTORY_MAX);
			tabs.open(to_file_tab_address(TEST_PATH_1));
			tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.remove_address(to_file_tab_address(TEST_PATH_1));
			assert.notInclude(tabs.back.map(to_tab_address_path), TEST_PATH_1);
			// going back skips nothing it shouldn't, and never lands on the removed file
			assert.notDeepEqual(tabs.go_back(), to_file_tab_address(TEST_PATH_1));
		});
	});

	describe('edge cases and integration', () => {
		test('ordered_tabs handles tabs not in tab_order', () => {
			// Create tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Manually manipulate tab_order to exclude tab2
			tabs.tab_order = [tab1.id];

			// ordered_tabs should include both tabs
			assert.strictEqual(tabs.ordered_tabs.length, 2);
			assert.strictEqual(tabs.ordered_tabs[0]!.id, tab1.id);
			assert.strictEqual(tabs.ordered_tabs[1]!.id, tab2.id);
		});

		test('complex tab workflow', () => {
			// Create a preview tab
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_1));
			assert.strictEqual(tabs.preview_tab_id, preview.id);
			assert.strictEqual(tabs.selected_tab_id, preview.id);

			// Create a permanent tab
			const permanent = tabs.open(to_file_tab_address(TEST_PATH_2));
			assert.isNull(tabs.preview_tab_id); // Preview was repurposed
			assert.strictEqual(tabs.selected_tab_id, permanent.id);

			// Create another preview tab
			const preview2 = tabs.preview(to_file_tab_address(TEST_PATH_3));
			assert.strictEqual(tabs.preview_tab_id, preview2.id);
			assert.strictEqual(tabs.selected_tab_id, preview2.id);

			// Select the permanent tab
			tabs.select_tab(permanent.id);
			assert.strictEqual(tabs.selected_tab_id, permanent.id);
			assert.strictEqual(tabs.preview_tab_id, preview2.id); // Preview status unchanged

			// Close the permanent tab
			tabs.close_tab(permanent.id);
			assert.strictEqual(tabs.selected_tab_id, preview2.id); // First remaining tab selected

			// Promote the preview tab
			tabs.promote_preview_to_permanent();
			assert.isNull(tabs.preview_tab_id);
			assert.strictEqual(tabs.selected_tab_id, preview2.id);

			// Reopen the closed tab
			tabs.reopen_last_closed_tab();
			assert.strictEqual(tabs.items.size, 2);
		});

		test('can handle many tabs efficiently', () => {
			// Create 10 tabs
			const start_time = performance.now();

			const tab_count = 10;
			const created_tabs = [];

			for (let i = 0; i < tab_count; i++) {
				const tab = tabs.open(
					to_file_tab_address(parse_or_throw(DiskfilePath, `/test/perf${i}.ts`))
				);
				created_tabs.push(tab);
			}

			// Verify all tabs were created
			assert.strictEqual(tabs.items.size, tab_count);

			// Time some operations to ensure they're reasonably fast
			const start_reorder = performance.now();
			tabs.move_tab(created_tabs[0]!.address, null);
			const reorder_time = performance.now() - start_reorder;

			// Close all tabs
			const start_close = performance.now();
			tabs.close_all_tabs();
			const close_time = performance.now() - start_close;

			// Total time
			const total_time = performance.now() - start_time;

			// Log times for performance analysis
			console.log(`Performance metrics for ${tab_count} tabs:
			- Creation: ${start_reorder - start_time}ms
			- Reorder: ${reorder_time}ms
			- Close all: ${close_time}ms
			- Total: ${total_time}ms`);

			// These aren't strict assertions since timing depends on the environment
			// Just ensure operations complete in a reasonable time
			assert.strictEqual(tabs.items.size, 0);
			assert.strictEqual(tabs.recently_closed_tabs.length, tab_count);
		});

		test('preview tab lifecycle with multiple operations', () => {
			// Create initial permanent tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Preview a file
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_3));
			assert.ok(preview.is_preview);

			// Double-click simulation - promote to permanent
			tabs.open_tab(preview.id);
			assert.ok(!preview.is_preview);
			assert.isNull(tabs.preview_tab_id);

			// Create a new preview
			const preview2 = tabs.preview(to_file_tab_address(TEST_PATH_4));
			assert.ok(preview2.is_preview);
			assert.notStrictEqual(preview2.id, preview.id);

			// Close the preview
			tabs.close_tab(preview2.id);
			assert.isNull(tabs.preview_tab_id);

			// All permanent tabs should remain
			assert.strictEqual(tabs.items.size, 3);
			assert.ok(tabs.items.by_id.has(tab1.id));
			assert.ok(tabs.items.by_id.has(tab2.id));
			assert.ok(tabs.items.by_id.has(preview.id));
		});

		test('by_path map updates correctly', () => {
			// Create tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));

			// Verify map contents
			assert.strictEqual(tabs.by_path.get(TEST_PATH_1), tab1);
			assert.strictEqual(tabs.by_path.get(TEST_PATH_2), tab2);
			assert.strictEqual(tabs.by_path.size, 2);

			// Create preview that reuses a tab
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_3));
			assert.strictEqual(tabs.by_path.get(TEST_PATH_3), preview);
			assert.strictEqual(tabs.by_path.size, 3);

			// Reuse preview for different file
			tabs.preview(to_file_tab_address(TEST_PATH_4));
			assert.ok(tabs.by_path.get(TEST_PATH_3) === undefined);
			assert.strictEqual(tabs.by_path.get(TEST_PATH_4), preview);
			assert.strictEqual(tabs.by_path.size, 3);

			// Close a tab
			tabs.close_tab(tab1.id);
			assert.ok(tabs.by_path.get(TEST_PATH_1) === undefined);
			assert.strictEqual(tabs.by_path.size, 2);
		});
	});

	describe('helper method tests', () => {
		test('#position_tab inserts tab correctly', () => {
			// Create tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));

			// Initial order
			assert.deepEqual(tabs.tab_order, [tab1.id, tab2.id, tab3.id]);

			tabs.move_tab(to_file_tab_address(TEST_PATH_3), to_file_tab_address(TEST_PATH_1));

			assert.strictEqual(tabs.tab_order[0], tab3.id);
			assert.strictEqual(tabs.tab_order[1], tab1.id);
			assert.strictEqual(tabs.tab_order[2], tab2.id);
		});

		test('#update_tab_history maintains correct order and size', () => {
			// Set a small max history for testing
			tabs.max_tab_history = 3;

			// Create and select tabs to build history
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			const tab3 = tabs.open(to_file_tab_address(TEST_PATH_3));
			const tab4 = tabs.open(to_file_tab_address(TEST_PATH_4));

			// Select in specific order
			tabs.select_tab(tab1.id);
			tabs.select_tab(tab2.id);
			tabs.select_tab(tab3.id);
			tabs.select_tab(tab4.id);

			// History should only contain last 3
			assert.strictEqual(tabs.recent_tab_ids.length, 3);
			assert.strictEqual(tabs.recent_tab_ids[0]!, tab4.id);
			assert.strictEqual(tabs.recent_tab_ids[1]!, tab3.id);
			assert.strictEqual(tabs.recent_tab_ids[2]!, tab2.id);
			assert.notInclude(tabs.recent_tab_ids, tab1.id);

			// Select an existing tab in history
			tabs.select_tab(tab2.id);

			// Should move to front
			assert.strictEqual(tabs.recent_tab_ids[0]!, tab2.id);
			assert.strictEqual(tabs.recent_tab_ids[1]!, tab4.id);
			assert.strictEqual(tabs.recent_tab_ids[2]!, tab3.id);
		});
	});

	describe('state consistency', () => {
		test('maintains consistency between tab_order and items collection', () => {
			// Create tabs
			tabs.open(to_file_tab_address(TEST_PATH_1));
			const tab2 = tabs.open(to_file_tab_address(TEST_PATH_2));
			tabs.open(to_file_tab_address(TEST_PATH_3));

			// Every tab in tab_order should exist in items
			for (const tab_id of tabs.tab_order) {
				assert.ok(tabs.items.by_id.has(tab_id));
			}

			// Close a tab
			tabs.close_tab(tab2.id);

			// Check consistency again
			assert.notInclude(tabs.tab_order, tab2.id);
			assert.ok(!tabs.items.by_id.has(tab2.id));

			// Reopen a tab
			tabs.reopen_last_closed_tab();

			// Check consistency once more
			for (const tab_id of tabs.tab_order) {
				assert.ok(tabs.items.by_id.has(tab_id));
			}
		});

		test('maintains consistency of derived properties', () => {
			// Create tabs
			const tab1 = tabs.open(to_file_tab_address(TEST_PATH_1));
			const preview = tabs.preview(to_file_tab_address(TEST_PATH_2));

			// Check derived properties
			assert.strictEqual(tabs.selected_tab, preview);
			assert.strictEqual(tabs.preview_tab, preview);
			assert.strictEqual(tabs.selected_path, TEST_PATH_2);

			// Select different tab
			tabs.select_tab(tab1.id);

			// Check updated derived properties
			assert.strictEqual(tabs.selected_tab, tab1);
			assert.strictEqual(tabs.selected_path, TEST_PATH_1);
			assert.strictEqual(tabs.preview_tab, preview); // Preview unchanged

			// Promote preview
			tabs.promote_preview_to_permanent();
			assert.ok(tabs.preview_tab === undefined);
		});
	});
});
