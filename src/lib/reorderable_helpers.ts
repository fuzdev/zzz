// @slop Claude Sonnet 3.7

import type {
	ReorderableDirection,
	ReorderableValidDropPosition,
	ReorderableItemId
} from './reorderable.svelte.ts';

// TODO maybe make this a DOM helper? in fuz_util?
/**
 * Which way an element's children run, from its computed style: a flex
 * container's `flex-direction`, a grid's `grid-auto-flow`, else `vertical`.
 * A grid with the default row flow reads `horizontal` even with one column.
 */
export const detect_reorderable_direction = (element: HTMLElement): ReorderableDirection => {
	const computed_style = window.getComputedStyle(element);
	const display = computed_style.display;

	// Check for grid layouts
	if (display === 'grid' || display === 'inline-grid') {
		const grid_auto_flow = computed_style.gridAutoFlow;
		return grid_auto_flow.includes('column') ? 'vertical' : 'horizontal';
	}

	// Check for flex layouts
	if (display === 'flex' || display === 'inline-flex') {
		const flex_direction = computed_style.flexDirection;
		return flex_direction.includes('column') ? 'vertical' : 'horizontal';
	}

	return 'vertical';
};

/**
 * The edge of the target item that an item dragged from `source_index` lands on:
 * the leading edge when it moves back, the trailing one when it moves forward.
 */
export const get_reorderable_drop_position = (
	direction: ReorderableDirection,
	source_index: number,
	target_index: number
): ReorderableValidDropPosition => {
	if (direction === 'horizontal') {
		return source_index > target_index ? 'left' : 'right';
	} else {
		return source_index > target_index ? 'top' : 'bottom';
	}
};

/**
 * Where the item at `source_index` ends up when dropped on the `position` side of
 * a different item, at `current_index`. Counted with the dragged item removed.
 */
export const calculate_reorderable_target_index = (
	source_index: number,
	current_index: number,
	position: ReorderableValidDropPosition
): number => {
	let target_index = current_index;

	// Adjust based on drop position
	if (position === 'bottom' || position === 'right') {
		target_index += 1;
	}

	// Adjust target index when moving from earlier position
	if (source_index < current_index) {
		target_index -= 1;
	}

	return target_index;
};

/** Whether `can_reorder` allows the move, as it does when there is none. */
export const is_reorder_allowed = (
	can_reorder: ((from_index: number, to_index: number) => boolean) | undefined,
	source_index: number,
	target_index: number
): boolean => !can_reorder || can_reorder(source_index, target_index);

/** Clamps `target_index` from 0 to `max_index + 1`, the place after the last item. */
export const validate_reorderable_target_index = (
	target_index: number,
	max_index: number
): number => {
	if (target_index < 0) return 0;
	if (target_index > max_index + 1) return max_index + 1;
	return target_index;
};

/** Makes the drag a move that carries `item_id` as plain text. */
export const set_reorderable_drag_data_transfer = (
	dataTransfer: DataTransfer,
	item_id: ReorderableItemId
): void => {
	dataTransfer.effectAllowed = 'move';
	dataTransfer.setData('text/plain', item_id);
	// TODO do we want this?
	// dataTransfer.setData('application/reorderable_item_id', item_id);
};
