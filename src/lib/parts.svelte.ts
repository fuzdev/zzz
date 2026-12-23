import { array, with_default_fn, type Infer, type InferInput } from '@fuzdev/fuz_schema/schema.ts';
import { type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { Part, PartJson, type PartJsonInput, type PartUnion } from './part.svelte.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import { create_single_index } from './indexed_collection_helpers.svelte.ts';
import { get_unique_name } from './helpers.ts';
import { cell_json_schema } from './cell_types.ts';

export const PartsJson = cell_json_schema(
	{
		items: with_default_fn(array(PartJson), () => [])
	},
	'Parts'
);
export type PartsJson = Infer<typeof PartsJson>;
export type PartsJsonInput = InferInput<typeof PartsJson>;

export interface PartsOptions extends CellOptions<typeof PartsJson> {}

export class Parts extends Cell<typeof PartsJson> {
	// Initialize items with proper typing and unified indexes
	readonly items: IndexedCollection<PartUnion> = new IndexedCollection({
		dispose_item: (part) => part.dispose(),
		indexes: [
			create_single_index({
				key: 'by_name',
				extractor: (part) => part.name
			}),
			create_single_index({
				key: 'by_diskfile_path',
				extractor: (part) => (part.type === 'diskfile' ? part.path : undefined)
			})
			// TODO an index over the rendered content? needs to be lazy, ideally a `reactive` index
		]
	});

	constructor(options: PartsOptions) {
		super(PartsJson, options);

		this.decoders = {
			items: create_collection_decoder(
				() => this.items.clear(),
				(json) => this.add(json)
			)
		};

		this.init();
	}

	/** Creates a part and adds it, named uniquely when `json.name` is missing or empty. */
	add(json: PartJsonInput): PartUnion {
		const j = !json.name ? { ...json, name: this.generate_unique_name('new part') } : json;
		const part = Part.create(this.app, j);
		this.items.add(part);
		return part;
	}

	/**
	 * Follows a renamed file: every file part here at `from`, sent turns'
	 * included, moves to `to`.
	 *
	 * @mutates this - the moved parts' `path`
	 */
	move_path(from: DiskfilePath, to: DiskfilePath): void {
		for (const part of this.items.values) {
			// `by_diskfile_path` is reactive, so it follows
			if (part.type === 'diskfile' && part.path === from) part.path = to;
		}
	}

	generate_unique_name(base_name: string = 'new part'): string {
		return get_unique_name(base_name, this.items.single_index('by_name'));
	}

	/** Removes and disposes a part. `false` when none here has `id`. */
	remove(id: Uuid): boolean {
		return this.items.remove(id);
	}

	/**
	 * Removes the parts in `ids` that no turn references anymore. Turns are the only
	 * owners of the parts in this collection — a prompt's parts are its own instances,
	 * and `Diskfile.part` is a lookup, not a reference.
	 *
	 * @returns the number of parts removed
	 */
	remove_unreferenced(ids: Iterable<Uuid>): number {
		const referenced: Set<Uuid> = new Set();
		for (const thread of this.app.threads.items.by_id.values()) {
			for (const turn of thread.turns.by_id.values()) {
				for (const id of turn.part_ids) referenced.add(id);
			}
		}
		const unreferenced: Array<Uuid> = [];
		for (const id of ids) {
			if (!referenced.has(id)) unreferenced.push(id);
		}
		return this.items.remove_many(unreferenced);
	}

	/**
	 * The file part in this collection at `path`, the last added when several
	 * share it. A prompt's own parts aren't here (`Prompts.filter_by_diskfile_path`).
	 */
	find_part_by_diskfile_path(path: string): PartUnion | undefined {
		return this.items.single_index('by_diskfile_path').get(path);
	}
}
