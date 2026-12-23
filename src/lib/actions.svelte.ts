import { array, with_default_fn, type Infer, type InferInput } from '@fuzdev/fuz_schema/schema.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { Action, ActionJson, type ActionJsonInput } from './action.svelte.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import { cell_json_schema } from './cell_types.ts';

export const HISTORY_LIMIT_DEFAULT = 512;

export const ActionsJson = cell_json_schema(
	{
		items: with_default_fn(array(ActionJson), () => [])
	},
	'Actions'
);
export type ActionsJson = Infer<typeof ActionsJson>;
export type ActionsJsonInput = InferInput<typeof ActionsJson>;

export interface ActionsOptions extends CellOptions<typeof ActionsJson> {
	/** @default HISTORY_LIMIT_DEFAULT */
	history_limit?: number;
}

/** The actions log: the last `history_limit` actions, oldest first. */
export class Actions extends Cell<typeof ActionsJson> {
	// TODO maybe rename to `history`, or extract an `ActionHistory` or more generic class
	readonly items: IndexedCollection<Action> = new IndexedCollection({
		// trimmed actions stop observing their action event and leave the cell registry
		dispose_item: (action) => action.dispose()
	});

	// TODO @many refactor this into the IndexedCollection -- if this state remains we can have a setter that forwards the value
	/** The most actions kept. Lowering it removes nothing until the next `add` or `set_json`. */
	history_limit: number = $state.raw(HISTORY_LIMIT_DEFAULT);

	// TODO filter/sort by method/kind? a `create_multi_index` on `method` would serve both

	constructor(options: ActionsOptions) {
		super(ActionsJson, options);

		if (options.history_limit !== undefined) {
			this.history_limit = options.history_limit;
		}

		this.decoders = {
			items: create_collection_decoder(
				() => this.items.clear(),
				(json) => this.add_from_json(json)
			)
		};

		this.init();
	}

	override set_json(value?: ActionsJsonInput): void {
		super.set_json(value);

		this.#trim_to_history_limit(); // TODO should be unnecessary to override `set_json` for this
	}

	add(action: Action): void {
		this.items.add(action);

		// TODO refactor
		this.#trim_to_history_limit();
	}

	add_from_json(action_json: ActionJsonInput): Action {
		const action = new Action({ app: this.app, json: action_json });
		this.add(action);
		return action;
	}

	// TODO @many refactor this into the IndexedCollection -- need to test the new behavior
	/** Removes the oldest actions past `history_limit`. */
	#trim_to_history_limit(): void {
		const excess = this.items.size - this.history_limit;
		if (excess <= 0) return;
		const ids = [];
		for (const action of this.items.by_id.values()) {
			ids.push(action.id);
			if (ids.length === excess) break;
		}
		this.items.remove_many(ids);
	}
}
