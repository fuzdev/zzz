import { array, with_default_fn, type Infer, type InferInput } from '@fuzdev/fuz_schema/schema.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { Model, ModelJson, type ModelJsonInput } from './model.svelte.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import {
	create_single_index,
	create_multi_index,
	create_derived_index
} from './indexed_collection_helpers.svelte.ts';
import { cell_json_schema } from './cell_types.ts';

export const ModelsJson = cell_json_schema(
	{
		items: with_default_fn(array(ModelJson), () => [])
	},
	'Models'
);
export type ModelsJson = Infer<typeof ModelsJson>;
export type ModelsJsonInput = InferInput<typeof ModelsJson>;

export interface ModelsOptions extends CellOptions<typeof ModelsJson> {}

export class Models extends Cell<typeof ModelsJson> {
	readonly items: IndexedCollection<Model> = new IndexedCollection({
		dispose_item: (model) => model.dispose(),
		indexes: [
			// TODO this is a mistake to have `name` be unique,
			// unless we prefix with `${provider_name}/${model_name}` and have some other property -
			// I think designing around multiple providers per model is the wrong approach,
			// because there may be a lot of details that need to be overridden per-provider,
			// although that could potentially work with some rules around overrrides
			create_single_index({
				key: 'name',
				extractor: (model) => model.name
			}),

			create_multi_index({
				key: 'provider_name',
				extractor: (model) => model.provider_name
			}),

			create_multi_index({
				key: 'tag',
				extractor: (model) => model.tags,
				matches: (model) => model.tags.length > 0
			}),

			create_derived_index({
				key: 'ordered_by_name',
				compute: (collection) => collection.values,
				sort: (a, b) => a.name.localeCompare(b.name)
			})
		]
	});

	readonly ordered_by_name: Array<Model> = $derived(this.items.derived_index('ordered_by_name'));

	constructor(options: ModelsOptions) {
		super(ModelsJson, options);

		// Add custom decoder for the items property,
		// which also prevents it from automatically overwriting our collection
		this.decoders = {
			items: create_collection_decoder(
				() => this.items.clear(),
				(json) => this.add(json)
			)
		};

		this.init();
	}

	add(model_json: ModelJsonInput): void {
		const model = new Model({ app: this.app, json: model_json });
		this.items.add(model);
	}

	add_many(models_json: Array<ModelJsonInput>): void {
		const models = models_json.map((json) => new Model({ app: this.app, json }));
		this.items.add_many(models);
	}

	find_by_name(name: string): Model | undefined {
		return this.items.by_optional('name', name);
	}

	/**
	 * The models with these names, in their order, skipping a name no model has.
	 * `undefined`, not empty, when none match.
	 */
	filter_by_names(names: Array<string>): Array<Model> | undefined {
		let found: Array<Model> | undefined = undefined;

		for (const name of names) {
			const model = this.items.by_optional('name', name);
			if (!model) continue;
			(found ??= []).push(model);
		}

		return found;
	}

	filter_by_tag(tag: string): ReadonlyArray<Model> {
		return this.items.where('tag', tag);
	}
}
