import {
	array,
	boolean,
	with_default,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { Prompt, PromptJson, type PromptJsonInput } from './prompt.svelte.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import { create_single_index, create_derived_index } from './indexed_collection_helpers.svelte.ts';
import { to_reordered_list } from './list_helpers.ts';
import type { DiskfilePath } from './diskfile_types.ts';
import { get_unique_name } from './helpers.ts';
import { cell_json_schema } from './cell_types.ts';

export const PromptsJson = cell_json_schema(
	{
		items: with_default_fn(array(PromptJson), () => []),
		show_sort_controls: with_default(boolean, false)
	},
	'Prompts'
);
export type PromptsJson = Infer<typeof PromptsJson>;
export type PromptsJsonInput = InferInput<typeof PromptsJson>;

export interface PromptsOptions extends CellOptions<typeof PromptsJson> {}

export class Prompts extends Cell<typeof PromptsJson> {
	// Initialize items with proper typing and unified indexes
	readonly items: IndexedCollection<Prompt> = new IndexedCollection({
		dispose_item: (prompt) => prompt.dispose(),
		indexes: [
			create_single_index({
				key: 'by_name',
				extractor: (prompt) => prompt.name
			}),

			create_derived_index({
				key: 'recent_prompts',
				compute: (collection) => collection.values,
				sort: (a, b) => new Date(b.created).getTime() - new Date(a.created).getTime(),
				onadd: (items, item) => {
					// Insert at the right position based on creation date
					const index = items.findIndex(
						(p) => new Date(item.created).getTime() > new Date(p.created).getTime()
					);
					if (index === -1) {
						items.push(item);
					} else {
						items.splice(index, 0, item);
					}
					return items;
				}
			}),

			create_derived_index({
				key: 'manual_order',
				compute: (collection) => collection.values
			})
		]
	});

	/**
	 * The focused tab's prompt — the active editor group's selected tab, when
	 * it's a prompt's (`{view: 'prompts', id}`) — so the list highlights it,
	 * and nothing while anything else is focused.
	 */
	readonly selected_id: Uuid | null = $derived.by(() => {
		const address = this.app.editor.active_group.selected_tab?.address;
		return address?.kind === 'view' && address.view === 'prompts' && address.id !== undefined
			? (address.id as Uuid)
			: null;
	});

	readonly selected: Prompt | undefined = $derived(
		this.selected_id ? this.items.by_id.get(this.selected_id) : undefined
	);

	/** Controls visibility of sort controls in the prompts list. */
	show_sort_controls: boolean = $state.raw()!;

	/** Ordered array of prompts derived from the `manual_order` index. */
	readonly ordered_items: Array<Prompt> = $derived(this.items.derived_index('manual_order'));

	constructor(options: PromptsOptions) {
		super(PromptsJson, options);

		this.decoders = {
			items: create_collection_decoder(
				() => this.items.clear(),
				(json) => this.add(json)
			)
		};

		this.init();
	}

	/**
	 * The prompts with a diskfile part for `path`. A prompt owns its part
	 * instances, so a file is matched by path, not by part identity.
	 */
	filter_by_diskfile_path(path: DiskfilePath): Array<Prompt> {
		// TODO add an index?
		return this.ordered_items.filter((prompt) =>
			prompt.parts.some((part) => part.type === 'diskfile' && part.path === path)
		);
	}

	/**
	 * Follows a renamed file: every prompt's file part at `from` moves to
	 * `to` (a prompt's parts are its own, not `Parts`').
	 *
	 * @mutates this - the moved parts' `path`
	 */
	move_path(from: DiskfilePath, to: DiskfilePath): void {
		for (const prompt of this.items.values) {
			for (const part of prompt.parts) {
				if (part.type === 'diskfile' && part.path === from) part.path = to;
			}
		}
	}

	add(json?: PromptJsonInput): Prompt {
		const j = !json?.name ? { ...json, name: this.generate_unique_name('new prompt') } : json;
		const prompt = new Prompt({ app: this.app, json: j });
		this.items.add(prompt);
		return prompt;
	}

	generate_unique_name(base_name: string = 'new prompt'): string {
		return get_unique_name(base_name, this.items.single_index('by_name'));
	}

	// TODO @many look into making these more generic, less manual bookkeeping
	add_many(prompts_json: Array<PromptJsonInput>): Array<Prompt> {
		const prompts = prompts_json.map((json) => new Prompt({ app: this.app, json }));
		this.items.add_many(prompts);
		return prompts;
	}

	/**
	 * Removes a prompt, disposing it with its parts — see `remove_many`.
	 */
	remove(prompt: Prompt): void {
		this.remove_many([prompt.id]);
	}

	/**
	 * Removes prompts, closing their tabs.
	 *
	 * @returns the number of prompts removed
	 */
	remove_many(prompt_ids: Array<Uuid>): number {
		const removed_count = this.items.remove_many(prompt_ids);
		for (const id of prompt_ids)
			this.app.editor.remove_address({ kind: 'view', view: 'prompts', id });
		return removed_count;
	}

	/**
	 * Shows a prompt in a tab of the active group (`tab_open`), a preview
	 * unless `permanent`.
	 */
	show(prompt_id: Uuid, permanent = false): void {
		this.app.intents.tab_open({ tab: { kind: 'view', view: 'prompts', id: prompt_id }, permanent });
	}

	reorder_prompts(from_index: number, to_index: number): void {
		this.items.indexes.manual_order = to_reordered_list(this.ordered_items, from_index, to_index);
	}

	/**
	 * Toggles the visibility of sort controls in the prompts list.
	 */
	toggle_sort_controls(value = !this.show_sort_controls): void {
		this.show_sort_controls = value;
	}
}
