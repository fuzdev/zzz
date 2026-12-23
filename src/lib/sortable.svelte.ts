// @slop Claude Sonnet 3.7

import type { Thunk } from '@fuzdev/fuz_util/function.ts';

export interface Sorter<T> {
	key: string;
	label: string;
	fn: (a: T, b: T) => number;
	/**
	 * Called before each sort (`SortableList`), to read the reactive state that
	 * signals a change `fn` can't track, like a field of a record replaced in place.
	 * Without it, that change doesn't re-sort.
	 */
	track?: () => unknown;
}

/**
 * Manages which of a reactive set of sorters is active. Sorting itself is the
 * consumer's (see `SortableList` and `sort_with_hint`).
 */
export class Sortable<T> {
	#sorters_getter: Thunk<Array<Sorter<T>>>;
	readonly sorters: Array<Sorter<T>> = $derived.by(() => this.#sorters_getter());

	#key_getter_default: Thunk<string | undefined> | undefined;
	readonly default_key: string | undefined = $derived.by(() => this.#key_getter_default?.());

	/** The active sorter's key, `''` when there are no sorters. */
	active_key: string = $state.raw('');

	readonly active_sorter: Sorter<T> | undefined = $derived(
		this.sorters.find((s) => s.key === this.active_key)
	);

	readonly active_sort_fn: ((a: T, b: T) => number) | undefined = $derived(this.active_sorter?.fn);

	constructor(
		sorters_getter: Thunk<Array<Sorter<T>>>,
		key_getter_default?: Thunk<string | undefined>
	) {
		this.#sorters_getter = sorters_getter;
		this.#key_getter_default = key_getter_default;

		this.update_active_key();
	}

	/**
	 * Sets the active key to the default one when a sorter has it, replacing a
	 * valid choice of the user's. Otherwise keeps the active key while a sorter
	 * has it, else takes the first sorter's.
	 *
	 * Called on construction only — nothing re-runs it when the sorters or
	 * the default key change, so call it again after they do.
	 */
	update_active_key(): void {
		const sorters = this.sorters;
		const default_key = this.default_key;

		if (!sorters.length) {
			this.active_key = '';
			return;
		}

		if (default_key && sorters.some((sorter) => sorter.key === default_key)) {
			this.active_key = default_key;
			return;
		}

		if (!sorters.some((sorter) => sorter.key === this.active_key)) {
			const first_sorter = sorters[0];
			if (first_sorter) {
				this.active_key = first_sorter.key;
			} else {
				// Should never happen due to length check above, but handle defensively
				console.error('Unexpected empty sorters array after length check');
				this.active_key = '';
			}
		}
	}
}

/**
 * Sorts a copy of `items`, starting from the order of `hint` — typically the
 * previous sorted result. The items still present keep their hinted order and
 * new ones are appended, so after a small change the input is nearly sorted,
 * which the engine's sort (TimSort in V8) handles in close to linear time
 * instead of a full `n log n` re-sort.
 *
 * With a consistent comparator that never returns 0 for two different items,
 * only the cost depends on `hint`, not the result: a stale or unrelated hint
 * just sorts slower. `sort_by_text` and `sort_by_numeric` break ties by `id`
 * for this.
 */
export const sort_with_hint = <T>(
	items: ReadonlyArray<T>,
	compare: (a: T, b: T) => number,
	hint: ReadonlyArray<T> | null | undefined
): Array<T> => {
	if (!hint?.length) return items.slice().sort(compare);
	const remaining = new Set(items);
	// duplicate items would collapse in the set, so they sort without the hint
	if (remaining.size !== items.length) return items.slice().sort(compare);
	const result: Array<T> = [];
	for (const item of hint) {
		if (remaining.delete(item)) result.push(item);
	}
	// a set iterates in insertion order, so new items keep their order in `items`
	for (const item of remaining) result.push(item);
	return result.sort(compare);
};

/** Something a sorter orders, told apart by its `id` when its values tie. */
export interface SortableItem {
	readonly id: string;
}

/**
 * What a sorter compares: a key of the item, or a function giving the value
 * for an item — for a value the item doesn't hold, like a path relative to a
 * directory.
 */
export type SortField<T> = keyof T | ((item: T) => unknown);

const to_field_value = <T>(item: T, field: SortField<T>): unknown =>
	typeof field === 'function' ? field(item) : item[field];

/**
 * Orders `a` and `b` by `id` — the tiebreak of `sort_by_text` and
 * `sort_by_numeric`, so items with equal values keep one order whatever the
 * input's. The order means nothing more: for a Uuid it's arbitrary.
 */
export const compare_sort_ids = (a: SortableItem, b: SortableItem): number =>
	a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * Creates a sorter that compares values as strings, by locale.
 * Falls back to `id` for equal values (`compare_sort_ids`).
 */
export const sort_by_text = <T extends SortableItem>(
	key: string,
	label: string,
	field: SortField<T>,
	direction: 'asc' | 'desc' = 'asc'
): Sorter<T> => {
	const multiplier = direction === 'desc' ? -1 : 1;
	return {
		key,
		label,
		fn: (a: T, b: T) => {
			const result =
				multiplier *
				String(to_field_value(a, field)).localeCompare(String(to_field_value(b, field)));
			return result !== 0 ? result : compare_sort_ids(a, b);
		}
	};
};

/**
 * Creates a numeric sorter with optional direction.
 * A `null` or `undefined` value (unknown, like a file's size the backend
 * couldn't say) sorts after every known one in both directions. A `NaN` isn't
 * handled: with one, the order depends on the input's.
 * Falls back to `id` for equal values (`compare_sort_ids`).
 */
export const sort_by_numeric = <T extends SortableItem>(
	key: string,
	label: string,
	field: SortField<T>,
	direction: 'asc' | 'desc' = 'asc'
): Sorter<T> => {
	return {
		key,
		label,
		fn: (item_a: T, item_b: T) => {
			const a = to_field_value(item_a, field) as number | null | undefined;
			const b = to_field_value(item_b, field) as number | null | undefined;
			let result: number;
			if (a == null || b == null) {
				// unknown values last, whichever the direction
				result = Number(a == null) - Number(b == null);
			} else {
				result = a < b ? -1 : a > b ? 1 : 0;
				if (direction === 'desc') result = -result;
			}
			return result !== 0 ? result : compare_sort_ids(item_a, item_b);
		}
	};
};
