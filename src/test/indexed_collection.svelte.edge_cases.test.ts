// @vitest-environment jsdom

import { test, describe, vi, assert } from 'vitest';
import { create_uuid, type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { IndexedCollection } from '#lib/indexed_collection.svelte.ts';
import {
	create_single_index,
	create_multi_index,
	create_derived_index
} from '#lib/indexed_collection_helpers.svelte.ts';

// Mock item type that implements IndexedItem
interface TestItem {
	id: Uuid;
	string_a: string;
	number_a: number | null;
	array_a: Array<string>;
	boolean_a: boolean;
}

// Helper function to create test items with predictable values
const create_test_item = (
	string_a: string,
	number_a: number | null = 0,
	array_a: Array<string> = [],
	boolean_a = true
): TestItem => ({
	id: create_uuid(),
	string_a,
	number_a,
	array_a,
	boolean_a
});

describe('IndexedCollection - Edge Cases', () => {
	test('handling null/undefined values in index extractors', () => {
		// Create indexes that handle null/undefined values explicitly
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				// Single index that filters out null values
				create_single_index({
					key: 'by_number_a',
					extractor: (item) => item.number_a // May return null
				}),

				// Multi-index that handles undefined values safely
				create_multi_index({
					key: 'by_array_a',
					extractor: (item) => (item.array_a.length > 0 ? item.array_a : undefined)
				})
			]
		});

		// Add items with edge case values
		const item1 = create_test_item('a1', 5, ['tag1']);
		const item2 = create_test_item('a2', null, ['tag2']);
		const item3 = create_test_item('a3', 10, []); // Empty array
		const item4 = create_test_item('a4', 15, ['tag1', 'tag3']);

		collection.add_many([item1, item2, item3, item4]);

		// Test retrieving with null values
		const null_item = collection.by_optional('by_number_a', null);
		assert.isDefined(null_item);
		assert.strictEqual(null_item.string_a, 'a2');

		// Test filtering with non-existing value
		assert.ok(collection.by_optional('by_number_a', 999) === undefined);

		// Test multi-index with shared array values
		const tag1_items = collection.where('by_array_a', 'tag1');
		assert.strictEqual(tag1_items.length, 2);
		assert.deepEqual(tag1_items.map((i) => i.string_a).sort(), ['a1', 'a4']);

		// Item with empty array should be excluded from by_array_a index
		assert.strictEqual(collection.where('by_array_a', undefined).length, 0);

		// Test removing an item with null value
		collection.remove(item2.id);
		assert.ok(collection.by_optional('by_number_a', null) === undefined);

		// Add another item with null value
		const item5 = create_test_item('a5', null, ['tag5']);
		collection.add(item5);
		const null_item_after = collection.by_optional('by_number_a', null);
		assert.isDefined(null_item_after);
		assert.strictEqual(null_item_after.string_a, 'a5');
	});

	test('handling duplicates in single indexes', () => {
		// Create a single index where multiple items might share the same key
		const console_warn_spy = vi.spyOn(console, 'warn').mockImplementation(() => {});

		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_single_index({
					key: 'by_prefix',
					extractor: (item) => item.string_a.substring(0, 1) // First char
				}),
				// Add explicit text index for easier item retrieval
				create_single_index({
					key: 'by_string_a',
					extractor: (item) => item.string_a
				})
			]
		});

		// Add items with duplicate prefixes
		const item1 = create_test_item('a123', 1);
		const item2 = create_test_item('a456', 2);
		const item3 = create_test_item('b789', 3);

		// Add them in a specific order
		collection.add(item1); // First 'a' item
		collection.add(item3); // Different prefix
		collection.add(item2); // Second 'a' item - should overwrite item1 in the index

		// Check that the latest addition wins for duplicate keys
		assert.strictEqual(collection.by_optional('by_prefix', 'a')?.string_a, 'a456');
		assert.strictEqual(collection.by_optional('by_prefix', 'b')?.string_a, 'b789');

		// Test what happens when removing an item that was overwritten in the index
		collection.remove(item2.id); // Remove the winning item

		// The index should now revert to the first item with the same key
		assert.strictEqual(collection.by_optional('by_prefix', 'a')?.string_a, 'a123');

		// Check that removing all items with the same key clears the index entry
		collection.remove(item1.id);
		assert.ok(collection.by_optional('by_prefix', 'a') === undefined);

		console_warn_spy.mockRestore();
	});

	test('batch operations performance', { timeout: 10000 }, () => {
		// Create a collection with multiple indexes to stress test performance
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_single_index({
					key: 'by_string_a',
					extractor: (item) => item.string_a
				}),

				create_multi_index({
					key: 'by_array_a',
					extractor: (item) => item.array_a
				}),

				create_derived_index({
					key: 'filtered_items',
					compute: (collection) => {
						const result = [];
						for (const item of collection.by_id.values()) {
							if (item.boolean_a && item.number_a !== null) {
								result.push(item);
							}
						}
						return result.sort((a, b) => (b.number_a || 0) - (a.number_a || 0));
					},
					matches: (item) => item.boolean_a && item.number_a !== null,
					sort: (a, b) => (b.number_a || 0) - (a.number_a || 0)
				})
			]
		});

		// Create a smaller batch with varied properties
		const test_batch = Array.from({ length: 100 }, (_, i) => {
			const boolean_a = i % 3 === 0;
			const number_a = i % 5 === 0 ? null : i;
			const array_a = [`tag${i % 10}`, `category${i % 5}`];
			return create_test_item(`item${i}`, number_a, array_a, boolean_a);
		});

		// Measure time to add all items
		const start_time = performance.now();
		collection.add_many(test_batch);
		const end_time = performance.now();

		// Just log the time, don't make strict assertions as performance varies by environment
		console.log(`Time to add 100 items with 3 indexes: ${end_time - start_time}ms`);

		// Verify all indexes were created correctly
		assert.strictEqual(collection.size, 100);
		assert.strictEqual(Object.keys(collection.indexes).length, 3);

		// Test various queries against the indexes
		assert.strictEqual(collection.by_optional('by_string_a', 'item23')?.number_a, 23);
		assert.strictEqual(collection.where('by_array_a', 'tag5').length, 10); // 10% of items have tag5
		assert.strictEqual(
			collection.derived_index('filtered_items').length,
			test_batch.filter((i) => i.boolean_a && i.number_a !== null).length
		);

		// Test removing half of the items
		const to_remove = test_batch.slice(0, 50).map((item) => item.id);
		const remove_start = performance.now();
		collection.remove_many(to_remove);
		const remove_end = performance.now();

		console.log(`Time to remove 50 items: ${remove_end - remove_start}ms`);
		assert.strictEqual(collection.size, 50);
	});

	test('error handling for invalid index type access', () => {
		// Create a collection with mix of index types
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_single_index({
					key: 'by_string_a',
					extractor: (item) => item.string_a
				}),
				create_multi_index({
					key: 'by_array_a',
					extractor: (item) => item.array_a
				})
			]
		});

		// Add a test item
		collection.add(create_test_item('a1', 1, ['tag1']));

		// Test accessing indexes with wrong methods
		assert.throws(() => {
			collection.where('by_string_a', 'a1'); // Using multi-index method on single index
		}); // Should throw error about index type mismatch

		assert.throws(() => {
			collection.by_optional<string>('by_array_a', 'tag1'); // Using single-index method on multi-index
		}); // Should throw error about index type mismatch

		assert.throws(() => {
			collection.derived_index('by_string_a'); // Using derived-index method on single index
		});

		assert.throws(() => {
			collection.single_index('missing');
		});
	});

	test('typed accessors reject an untyped custom index', () => {
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [{ key: 'count', compute: (collection) => collection.size }]
		});

		assert.strictEqual(collection.indexes.count, 0);
		assert.throws(() => collection.single_index('count'), /untyped/);
		assert.throws(() => collection.where('count', 0), /untyped/);
	});

	test('custom complex index behaviors', () => {
		// Create a collection with a custom index that has advanced logic
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				// Add explicit string_a index for lookup
				create_single_index({
					key: 'by_string_a',
					extractor: (item) => item.string_a
				}),
				// Custom index that maintains an aggregated stats object
				{
					key: 'stats',
					compute: (collection) => {
						const items = collection.values;
						return {
							count: items.length,
							boolean_a_true_count: items.filter((i) => i.boolean_a).length,
							boolean_a_false_count: items.filter((i) => !i.boolean_a).length,
							sum_number_a: items.reduce((sum, i) => sum + (i.number_a || 0), 0),
							array_a_frequency: items.reduce<Record<string, number>>((freq, item) => {
								for (const value of item.array_a) {
									freq[value] = (freq[value] || 0) + 1;
								}
								return freq;
							}, {})
						};
					},
					onadd: (stats: any, item: TestItem) => {
						stats.count++;
						if (item.boolean_a) stats.boolean_a_true_count++;
						else stats.boolean_a_false_count++;
						stats.sum_number_a += item.number_a || 0;

						// Update array_a frequencies
						for (const value of item.array_a) {
							stats.array_a_frequency[value] = (stats.array_a_frequency[value] || 0) + 1;
						}

						return stats;
					},
					onremove: (stats: any, item: TestItem) => {
						stats.count--;
						if (item.boolean_a) stats.boolean_a_true_count--;
						else stats.boolean_a_false_count--;
						stats.sum_number_a -= item.number_a || 0;

						// Update array_a frequencies
						for (const value of item.array_a) {
							stats.array_a_frequency[value]--;
							if (stats.array_a_frequency[value] === 0) {
								delete stats.array_a_frequency[value];
							}
						}
						return stats;
					}
				}
			]
		});

		// Add items to test stats tracking
		const item1 = create_test_item('a1', 10, ['tag1', 'tag2'], true);
		const item2 = create_test_item('a2', 20, ['tag2', 'tag3'], false);
		const item3 = create_test_item('a3', 30, ['tag1', 'tag3'], true);

		collection.add(item1);
		collection.add(item2);
		collection.add(item3);

		// Check that stats were computed correctly
		const stats: {
			count: number;
			boolean_a_true_count: number;
			boolean_a_false_count: number;
			sum_number_a: number;
			array_a_frequency: Record<string, number>;
		} = collection.indexes.stats;

		assert.strictEqual(stats.count, 3);
		assert.strictEqual(stats.boolean_a_true_count, 2);
		assert.strictEqual(stats.boolean_a_false_count, 1);
		assert.strictEqual(stats.sum_number_a, 60);
		assert.deepEqual(stats.array_a_frequency, {
			tag1: 2,
			tag2: 2,
			tag3: 2
		});

		// Test incremental update - add an item
		collection.add(create_test_item('a4', 40, ['tag1', 'tag4'], false));

		assert.strictEqual(stats.count, 4);
		assert.strictEqual(stats.boolean_a_true_count, 2);
		assert.strictEqual(stats.boolean_a_false_count, 2);
		assert.strictEqual(stats.sum_number_a, 100);
		assert.strictEqual(stats.array_a_frequency.tag1, 3);
		assert.strictEqual(stats.array_a_frequency.tag4, 1);

		// Test incremental update - remove an item
		// Store the item reference first to ensure it exists
		const item1_ref = collection.by_optional('by_string_a', 'a1');
		assert.isDefined(item1_ref); // Make sure we found it
		collection.remove(item1_ref.id);

		assert.strictEqual(stats.count, 3);
		assert.strictEqual(stats.boolean_a_true_count, 1);
		assert.strictEqual(stats.boolean_a_false_count, 2);
		assert.strictEqual(stats.sum_number_a, 90);
		assert.strictEqual(stats.array_a_frequency.tag1, 2);
		assert.strictEqual(stats.array_a_frequency.tag2, 1);
	});

	test('multi-index array instance consistency', () => {
		// The index is recomputed on a change, then cached: reads between changes
		// return the same array instances
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_boolean_a',
					extractor: (item) => item.boolean_a
				})
			]
		});

		// Get the array before adding items
		const true_items_before = collection.where('by_boolean_a', true);
		assert.strictEqual(true_items_before.length, 0);

		// Add items
		const item1 = create_test_item('a1', 1, [], true);
		const item2 = create_test_item('a2', 2, [], false);
		collection.add_many([item1, item2]);

		// Get arrays after adding items
		const true_items_after = collection.where('by_boolean_a', true);
		const false_items_after = collection.where('by_boolean_a', false);

		// Reading again without a change returns the same array instances
		assert.strictEqual(collection.where('by_boolean_a', true), true_items_after);
		assert.strictEqual(collection.where('by_boolean_a', false), false_items_after);

		// Arrays should have the correct content
		assert.deepEqual(true_items_after, [item1]);
		assert.deepEqual(false_items_after, [item2]);

		// The array read before the change is a snapshot, not a live view
		assert.strictEqual(true_items_before.length, 0);
	});

	test('multi-index reactivity behavior outside reactive context', () => {
		// A `$derived` outside any effect follows the collection when read
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_number_group',
					extractor: (item) => {
						if (item.number_a === null) return 'null';
						if (item.number_a < 10) return 'small';
						if (item.number_a < 50) return 'medium';
						return 'large';
					}
				})
			]
		});

		const small_items = $derived(collection.where('by_number_group', 'small'));
		const medium_items = $derived(collection.where('by_number_group', 'medium'));
		const large_items = $derived(collection.where('by_number_group', 'large'));
		const lengths = () => [small_items.length, medium_items.length, large_items.length];

		// Initial state
		assert.deepEqual(lengths(), [0, 0, 0]);

		// Add items
		collection.add(create_test_item('a1', 5));
		assert.deepEqual(lengths(), [1, 0, 0]);

		collection.add(create_test_item('a2', 25));
		assert.deepEqual(lengths(), [1, 1, 0]);

		collection.add(create_test_item('a3', 75));
		assert.deepEqual(lengths(), [1, 1, 1]);

		// Add multiple items
		collection.add_many([
			create_test_item('a4', 8),
			create_test_item('a5', 35),
			create_test_item('a6', 100)
		]);
		assert.deepEqual(lengths(), [2, 2, 2]);
	});

	test('multi-index maintains same array with complex extractors', () => {
		// Extractors that return arrays or undefined
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_tags',
					extractor: (item) => item.array_a
				}),
				create_multi_index({
					key: 'by_conditional_tags',
					extractor: (item) => {
						// only index if boolean_a is true
						return item.boolean_a ? item.array_a : undefined;
					}
				})
			]
		});

		// Add items with various tag configurations
		const item1 = create_test_item('a1', 1, ['tag1', 'tag2'], true);
		const item2 = create_test_item('a2', 2, ['tag2', 'tag3'], false);
		const item3 = create_test_item('a3', 3, ['tag1', 'tag3'], true);

		collection.add_many([item1, item2, item3]);

		const tag1_items = collection.where('by_tags', 'tag1');
		const tag2_items = collection.where('by_tags', 'tag2');
		const conditional_tag1_items = collection.where('by_conditional_tags', 'tag1');

		// Verify state
		assert.strictEqual(tag1_items.length, 2); // item1, item3
		assert.strictEqual(tag2_items.length, 2); // item1, item2
		assert.strictEqual(conditional_tag1_items.length, 2); // item1, item3 (both have boolean_a true)

		// Get references again - should be same instances
		assert.strictEqual(collection.where('by_tags', 'tag1'), tag1_items);
		assert.strictEqual(collection.where('by_tags', 'tag2'), tag2_items);
		assert.strictEqual(collection.where('by_conditional_tags', 'tag1'), conditional_tag1_items);
	});

	test('multi-index sort functionality', () => {
		// Test that sorted multi-indexes maintain order
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_boolean_sorted',
					extractor: (item) => item.boolean_a,
					sort: (a, b) => (a.number_a || 0) - (b.number_a || 0) // ascending by number
				})
			]
		});

		// Add items out of order
		const item1 = create_test_item('a1', 30, [], true);
		const item2 = create_test_item('a2', 10, [], true);
		const item3 = create_test_item('a3', 20, [], true);

		collection.add_many([item1, item2, item3]);

		const where_true = () =>
			collection.where('by_boolean_sorted', true).map((i: TestItem) => i.string_a);

		// Verify initial sort order
		assert.deepEqual(where_true(), ['a2', 'a3', 'a1']);

		// Add new item that should be inserted in middle
		const item4 = create_test_item('a4', 25, [], true);
		collection.add(item4);

		// Verify the bucket maintains sort order
		assert.deepEqual(where_true(), ['a2', 'a3', 'a4', 'a1']);

		// Add item at beginning
		const item5 = create_test_item('a5', 5, [], true);
		collection.add(item5);

		assert.deepEqual(where_true(), ['a5', 'a2', 'a3', 'a4', 'a1']);

		// Remove middle item
		collection.remove(item3.id);
		assert.deepEqual(where_true(), ['a5', 'a2', 'a4', 'a1']);
	});

	test('multi-index empty bucket behavior', () => {
		// A value's items appear with its first item and are gone with its last
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_category',
					extractor: (item) => item.string_a.split('_')[0] // extract prefix before underscore
				})
			]
		});

		const category_x = () => collection.where('by_category', 'x');
		assert.strictEqual(category_x().length, 0);

		// Add item to create bucket
		const item1 = create_test_item('x_1', 1);
		collection.add(item1);
		assert.strictEqual(category_x().length, 1);

		// Reading again without a change returns the same instance
		assert.strictEqual(category_x(), category_x());

		// Add more items
		collection.add_many([
			create_test_item('x_2', 2),
			create_test_item('x_3', 3),
			create_test_item('y_1', 4)
		]);
		assert.strictEqual(category_x().length, 3);

		// Remove all x items
		const x_ids = category_x().map((item) => item.id);
		collection.remove_many(x_ids);

		// After removal, x reads empty and y is untouched
		assert.strictEqual(category_x().length, 0);
		assert.strictEqual(collection.where('by_category', 'y').length, 1);
	});

	test('multi-index behavior with bucket deletion and recreation', () => {
		// A value's items are gone when its last item is, and back with a new one
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_prefix',
					extractor: (item) => item.string_a.charAt(0)
				})
			]
		});

		const a_items = () => collection.where('by_prefix', 'a');
		assert.strictEqual(a_items().length, 0);

		// Add and remove items
		const item1 = create_test_item('a1', 1);
		collection.add(item1);
		assert.deepEqual(a_items(), [item1]);

		collection.remove(item1.id);
		// The array is now empty
		assert.strictEqual(a_items().length, 0);

		// Add items again
		const item2 = create_test_item('a2', 2);
		collection.add(item2);
		assert.deepEqual(a_items(), [item2]);
	});

	test('multi-index with undefined extractor results', () => {
		// Test indexes that conditionally return undefined
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_even_numbers',
					extractor: (item) => {
						if (item.number_a === null) return undefined;
						if (item.number_a % 2 === 0) return 'even';
						return undefined; // odd numbers not indexed
					}
				})
			]
		});

		// Add items
		collection.add_many([
			create_test_item('a1', 2), // even
			create_test_item('a2', 3), // odd - not indexed
			create_test_item('a3', 4), // even
			create_test_item('a4', null) // null - not indexed
		]);

		const even_items = collection.where('by_even_numbers', 'even');
		assert.strictEqual(even_items.length, 2);
		assert.deepEqual(even_items.map((i) => i.string_a).sort(), ['a1', 'a3']);

		// Undefined key should return empty array
		const undefined_items = collection.where('by_even_numbers', undefined);
		assert.strictEqual(undefined_items.length, 0);
	});

	test('multi-index preserves array reference consistency', () => {
		// Comprehensive test of array references between and across changes
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_category',
					extractor: (item) => item.string_a.split('_')[0]
				})
			]
		});

		const cat_a = () => collection.where('by_category', 'a');
		const cat_b = () => collection.where('by_category', 'b');

		// Step 1: Initially empty
		assert.strictEqual(cat_a().length, 0);
		assert.strictEqual(cat_b().length, 0);

		// Step 2: Add items
		collection.add_many([
			create_test_item('a_1', 1),
			create_test_item('a_2', 2),
			create_test_item('b_1', 3)
		]);

		// Step 3: Verify the arrays, the same instances between changes
		assert.strictEqual(cat_a().length, 2);
		assert.strictEqual(cat_b().length, 1);
		assert.strictEqual(collection.where('by_category', 'a'), cat_a());
		assert.strictEqual(collection.where('by_category', 'b'), cat_b());

		// Step 4: Remove some items
		const a_1 = cat_a().find((i) => i.string_a === 'a_1');
		collection.remove(a_1!.id);
		assert.strictEqual(cat_a().length, 1);

		// Step 5: Remove all items from a category
		const a_2 = cat_a().find((i) => i.string_a === 'a_2');
		collection.remove(a_2!.id);
		assert.strictEqual(cat_a().length, 0);
		assert.strictEqual(cat_b().length, 1);
	});

	test('reactive context tracking with $derived', () => {
		// Test that reactivity works properly in reactive contexts
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_boolean_a',
					extractor: (item) => item.boolean_a
				})
			]
		});

		// Create derived values that track array lengths
		const true_count = $derived(collection.where('by_boolean_a', true).length);
		const false_count = $derived(collection.where('by_boolean_a', false).length);
		const counts = () => [true_count, false_count];

		// Initial state
		assert.deepEqual(counts(), [0, 0]);

		// Add items
		collection.add_many([
			create_test_item('a1', 1, [], true),
			create_test_item('a2', 2, [], false),
			create_test_item('a3', 3, [], true)
		]);

		// Derived values should update
		assert.deepEqual(counts(), [2, 1]);

		// Remove an item
		const items = collection.where('by_boolean_a', true);
		collection.remove(items[0]!.id);

		assert.deepEqual(counts(), [1, 1]);
	});

	test('a $derived over a multi index follows adds and removes', () => {
		const collection: IndexedCollection<TestItem> = new IndexedCollection({
			indexes: [
				create_multi_index({
					key: 'by_tags',
					extractor: (item) => item.array_a
				})
			]
		});

		// Create reactive context to observe changes
		const tag1_derived_length = $derived(collection.where('by_tags', 'tag1').length);
		const tag1_length = () => tag1_derived_length;

		// Initial state
		assert.strictEqual(tag1_length(), 0);

		// Add items
		collection.add_many([
			create_test_item('a1', 1, ['tag1', 'tag2']),
			create_test_item('a2', 2, ['tag1', 'tag3'])
		]);

		// Derived value should update
		assert.strictEqual(tag1_length(), 2);

		// Remove an item
		const tag1_items = collection.where('by_tags', 'tag1');
		collection.remove(tag1_items[0]!.id);

		// Derived value should update again
		assert.strictEqual(tag1_length(), 1);
	});
});
