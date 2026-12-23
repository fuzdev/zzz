// @slop Claude Sonnet 3.7

import { object, type Infer } from '@fuzdev/fuz_schema/schema.ts';
import { UuidWithDefault } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { SvelteMap } from 'svelte/reactivity';

import type { IndexDefinition, IndexedCollection } from './indexed_collection.svelte.ts';

// TODO @many rethink the indexed collection API -
// particularly type safety, performance, and integration with Svelte patterns -
// consider the whole graph's POV, not just individual collections, for relationships/transactions

/** What an `IndexedCollection` can store. */
export const IndexedItem = object({
	id: UuidWithDefault
});
export type IndexedItem = Infer<typeof IndexedItem>;

// TODO I think these helpers should be on the base cell for type inference, `this.create_single_index`,
// but the extracted logic could still be here if it made the base class cleaner, or if these are usefully reusable

export interface IndexOptions<T extends IndexedItem> {
	/** Unique key for this index. */
	key: string;

	/** Whether an item belongs in the index, every item when omitted. */
	matches?: (item: T) => boolean;
}

export interface KeyedIndexOptions<T extends IndexedItem> extends IndexOptions<T> {
	/**
	 * Declares that the extracted key(s) of an item never change while it's in
	 * the collection, so the index is maintained incrementally on add and remove,
	 * and is reactive per key through a `SvelteMap`. Adding or removing an item
	 * never scans the collection, only the items that share a key with it.
	 * `matches` must likewise give the same answer for an item for as long as it's in
	 * the collection. If a key or a match does change, lookups go stale, and a single
	 * index can fall back to an item that has left — only use it for identity-like
	 * fields (like a diskfile's `path`).
	 *
	 * By default the index is `reactive`: a `$derived` rebuilt from every item on the next read
	 * after the collection or any reactive field the extractor (or `matches`) reads changes,
	 * so it stays correct when a field like `name` is edited. The costs:
	 *
	 * - every rebuild makes a new map, so everything reading the index re-runs
	 *   on any change to the collection or an indexed field, not just the keys it read
	 * - reads outside a reactive context (event handlers, plain functions) can't rely on
	 *   change notifications, so each one checks all O(n) dependencies — fine for occasional
	 *   lookups, but code that adds an item and then reads the index in a loop is O(n²)
	 *
	 * Opt into `immutable_key` for large or busy collections when the key allows it.
	 */
	immutable_key?: boolean;
}

export interface SingleIndexOptions<T extends IndexedItem, K> extends KeyedIndexOptions<T> {
	/** The item's key. `undefined` leaves the item out of the index. */
	extractor: (item: T) => K;
}

/**
 * Create a single-value index (one key maps to one item).
 * When several items share a key, the last one added wins, and removing it
 * falls back to the last remaining one.
 */
export const create_single_index = <T extends IndexedItem, K>(
	options: SingleIndexOptions<T, K>
): IndexDefinition<T, Map<K, T>> => {
	const { key, extractor, matches } = options;

	if (!options.immutable_key) {
		return {
			key,
			type: 'single',
			matches,
			reactive: true,
			compute: (collection) => fill_single_map(new Map<K, T>(), collection.by_id.values(), options)
		};
	}

	// Each map's shadowed holders — the earlier items sharing a key with the
	// indexed one, oldest first — tracked only for keys held by several items,
	// so a removal finds its fallback without scanning the collection.
	// Keyed by the map, so one definition can serve several collections.
	const shadowed_by_map: WeakMap<Map<K, T>, Map<K, Array<T>>> = new WeakMap();

	const get_shadowed = (map: Map<K, T>): Map<K, Array<T>> => {
		let shadowed = shadowed_by_map.get(map);
		if (!shadowed) shadowed_by_map.set(map, (shadowed = new Map()));
		return shadowed;
	};

	const add_item = (map: Map<K, T>, item: T): void => {
		if (!should_include_item(item, matches)) return;
		const extract_key = extractor(item);
		if (extract_key === undefined) return;
		const current = map.get(extract_key);
		if (current) {
			const shadowed = get_shadowed(map);
			const holders = shadowed.get(extract_key);
			if (holders) {
				holders.push(current);
			} else {
				shadowed.set(extract_key, [current]);
			}
		}
		map.set(extract_key, item);
	};

	return {
		key,
		type: 'single',
		matches,
		compute: (collection) => {
			const map = new SvelteMap<K, T>();
			for (const item of collection.by_id.values()) add_item(map, item);
			return map;
		},
		onadd: (map, item) => {
			add_item(map, item);
			return map;
		},
		onremove: (map, item) => {
			if (!should_include_item(item, matches)) return map;

			const extract_key = extractor(item);
			if (extract_key === undefined) return map;

			const shadowed = shadowed_by_map.get(map);
			const holders = shadowed?.get(extract_key);

			if (map.get(extract_key)?.id === item.id) {
				// the indexed item leaves — the last remaining holder takes over, matching `compute`
				const fallback = holders?.pop();
				if (fallback) {
					map.set(extract_key, fallback);
					if (!holders!.length) shadowed!.delete(extract_key);
				} else {
					map.delete(extract_key);
				}
			} else if (holders) {
				// a shadowed item leaves — the indexed one stays
				const index = holders.findIndex((h) => h.id === item.id);
				if (index !== -1) {
					holders.splice(index, 1);
					if (!holders.length) shadowed!.delete(extract_key);
				}
			}

			return map;
		}
	};
};

export interface MultiIndexOptions<T extends IndexedItem, K> extends KeyedIndexOptions<T> {
	/**
	 * The item's key or keys. `undefined` leaves the item out of the index, and a key
	 * given twice lists the item twice under it.
	 */
	extractor: (item: T) => K | Array<K> | undefined;

	/** Sorts the items of each key. Without it they're in the order they were added. */
	sort?: (a: T, b: T) => number;
}

/** Create a multi-value index (one key maps to many items). */
export const create_multi_index = <T extends IndexedItem, K>(
	options: MultiIndexOptions<T, K>
): IndexDefinition<T, Map<K, Array<T>>> => {
	const { key, extractor, matches, sort } = options;

	if (!options.immutable_key) {
		return {
			key,
			type: 'multi',
			matches,
			reactive: true,
			compute: (collection) => {
				const map: Map<K, Array<T>> = new Map();
				for (const item of collection.by_id.values()) {
					if (!should_include_item(item, matches)) continue;
					for_each_key(extractor(item), (k) => {
						if (k === undefined) return;
						const items = map.get(k);
						if (items) {
							items.push(item);
						} else {
							map.set(k, [item]);
						}
					});
				}
				if (sort) {
					for (const items of map.values()) {
						items.sort(sort);
					}
				}
				return map;
			}
		};
	}

	return {
		key,
		type: 'multi',
		matches,
		compute: (collection) => {
			const map: SvelteMap<K, Array<T>> = new SvelteMap();
			for (const item of collection.by_id.values()) {
				if (!should_include_item(item, matches)) continue;
				for_each_key(extractor(item), (k) => add_to_multi_map(map, k, item, sort));
			}
			return map;
		},
		onadd: (map, item) => {
			if (!should_include_item(item, matches)) return map;
			for_each_key(extractor(item), (k) => add_to_multi_map(map, k, item, sort));
			return map;
		},
		onremove: (map, item) => {
			if (!should_include_item(item, matches)) return map;
			for_each_key(extractor(item), (k) => remove_from_multi_map(map, k, item));
			return map;
		}
	};
};

// TODO maybe renamed? obviously overlaps with Svelte derived and doesn't use it -
// the goal is the be incremental, but that's the right API here?
// see the comment at the top of the file too
export interface DerivedIndexOptions<
	T extends IndexedItem,
	TResult extends Array<T> = Array<T>
> extends IndexOptions<T> {
	/**
	 * Computes the array the index starts from. It only ever sees an empty collection
	 * (`IndexDefinition.compute`), so filtering here does nothing: filter with `matches`
	 * or `onadd`.
	 */
	compute: (collection: IndexedCollection<T>) => TResult;

	/**
	 * Sorts the array on each add, unless `onadd` replaces the default. Without
	 * either, items are in the order they were added.
	 */
	sort?: (a: T, b: T) => number;

	/** Replaces the default, which appends the item, then sorts by `sort` if given. */
	onadd?: (items: TResult, item: T, collection: IndexedCollection<T>) => TResult;

	/** Replaces the default, which removes the item by its `id`. */
	onremove?: (items: TResult, item: T, collection: IndexedCollection<T>) => TResult;
}

/**
 * Creates an incremental index holding an array of items, all of them or those
 * `matches` accepts.
 *
 * `matches` must give the same answer for an item for as long as it's in the
 * collection: one it no longer accepts stays in the index after it's removed.
 * A change to a field `sort` reads doesn't move the item until the next add.
 */
export const create_derived_index = <T extends IndexedItem, TResult extends Array<T> = Array<T>>(
	options: DerivedIndexOptions<T, TResult>
): IndexDefinition<T, TResult> => {
	return {
		key: options.key,
		type: 'derived',
		matches: options.matches,
		compute: (collection) => {
			const result = options.compute(collection);
			if (options.sort) {
				// sort a copy — never reorder the array `compute` returned
				return result.slice().sort(options.sort) as TResult;
			}
			return result;
		},
		onadd: (items, item, collection) => {
			// Use custom handler if provided
			if (options.onadd) {
				return options.onadd(items, item, collection);
			}

			// Default behavior for arrays
			if (should_include_item(item, options.matches)) {
				items.push(item);
				if (options.sort) {
					items.sort(options.sort); // TODO @many incremental patterns -- here, maybe instead of sorting, insert at the right index? and maybe clone the array if not pushing?
				}
			}
			return items;
		},
		onremove: (items, item, collection) => {
			// Use custom handler if provided
			if (options.onremove) {
				return options.onremove(items, item, collection);
			}

			// Default behavior for arrays
			if (should_include_item(item, options.matches)) {
				const index = items.findIndex((i) => i.id === item.id);
				if (index !== -1) {
					items.splice(index, 1); // TODO @many incremental patterns -- here, maybe instead of splicing, remove at the right index, and clone the array if not popping?
				}
			}
			return items;
		}
	};
};

const should_include_item = <T extends IndexedItem>(
	item: T,
	matches?: (item: T) => boolean
): boolean => !matches || matches(item);

/** Fills `map` with the single-index entries of `items`, later items winning. */
const fill_single_map = <T extends IndexedItem, K, TMap extends Map<K, T>>(
	map: TMap,
	items: Iterable<T>,
	options: SingleIndexOptions<T, K>
): TMap => {
	for (const item of items) {
		if (!should_include_item(item, options.matches)) continue;
		const extract_key = options.extractor(item);
		if (extract_key !== undefined) {
			map.set(extract_key, item);
		}
	}
	return map;
};

/** Calls `fn` with each key a multi-index extractor returned. */
const for_each_key = <K>(keys: K | Array<K> | undefined, fn: (key: K) => void): void => {
	if (keys === undefined) return;
	if (Array.isArray(keys)) {
		for (const k of keys) fn(k);
	} else {
		fn(keys);
	}
};

const add_to_multi_map = <T extends IndexedItem, K>(
	map: Map<K, Array<T>>,
	key: K,
	item: T,
	sort?: (a: T, b: T) => number
): void => {
	if (key === undefined) return;

	let items = map.get(key);
	if (!items) {
		const value = $state([]);
		map.set(key, (items = value));
	}
	items.push(item); // TODO maybe optimize to insert at index=0 (or similar heuristics) using the sort fn

	if (sort) {
		items.sort(sort); // TODO instead of sorting all, maybe find the insertion index instead?
	}
};

const remove_from_multi_map = <T extends IndexedItem, K>(
	map: Map<K, Array<T>>,
	key: K,
	item: T
): void => {
	if (key === undefined) return;

	const items = map.get(key);
	if (!items) return;

	const index = items.findIndex((i) => i.id === item.id);
	if (index === -1) return;

	if (items.length === 1) {
		// If this was the last item, remove the key entirely
		map.delete(key);
	} else {
		// Remove just this item
		items.splice(index, 1);
	}
};
