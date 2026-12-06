import {
	array,
	boolean,
	with_default,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import { type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { get_datetime_now } from './datetime.ts';
import { Cell, type CellOptions } from './cell.svelte.ts';
import { Chat, ChatJson, type ChatJsonInput } from './chat.svelte.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import { create_single_index, create_derived_index } from './indexed_collection_helpers.svelte.ts';
import { to_reordered_list } from './list_helpers.ts';
import { get_unique_name } from './helpers.ts';
import { chat_template_defaults } from './config_defaults.ts';
import type { ChatTemplate } from './chat_template.ts';
import { cell_json_schema } from './cell_types.ts';

export const ChatsJson = cell_json_schema(
	{
		items: with_default_fn(array(ChatJson), () => []),
		show_sort_controls: with_default(boolean, false),
		/**
		 * Whether auto-naming may send a chat's first exchange to the naming
		 * model when it's on a different provider than the one the exchange went
		 * to. Off, a chat is auto-named only through its own provider.
		 */
		autoname_across_providers: with_default(boolean, false)
	},
	'Chats'
);
export type ChatsJson = Infer<typeof ChatsJson>;
export type ChatsJsonInput = InferInput<typeof ChatsJson>;

export interface ChatsOptions extends CellOptions<typeof ChatsJson> {}

export class Chats extends Cell<typeof ChatsJson> {
	readonly items: IndexedCollection<Chat> = new IndexedCollection({
		dispose_item: (chat) => chat.dispose(),
		indexes: [
			create_single_index({
				key: 'by_name',
				extractor: (chat) => chat.name
			}),

			create_derived_index({
				key: 'manual_order',
				compute: (collection) => collection.values
			})
		]
	});

	/**
	 * The focused tab's chat — the active editor group's selected tab, when
	 * it's a chat's — so the lists highlight it, and nothing while a file or
	 * a page is focused.
	 */
	readonly selected_id: Uuid | null = $derived.by(() => {
		const address = this.app.editor.active_group.selected_tab?.address;
		return address?.kind === 'chat' ? address.id : null;
	});

	readonly selected: Chat | undefined = $derived(
		this.selected_id ? this.items.by_id.get(this.selected_id) : undefined
	);

	/** Controls visibility of sort controls in the chats list. */
	show_sort_controls: boolean = $state.raw()!;

	/** Whether auto-naming may cross providers — see `ChatsJson`. */
	autoname_across_providers: boolean = $state.raw()!;

	/** Ordered array of chats derived from the `manual_order` index. */
	readonly ordered_items: Array<Chat> = $derived(this.items.derived_index('manual_order'));

	readonly items_by_name = $derived(this.items.single_index('by_name'));

	constructor(options: ChatsOptions) {
		super(ChatsJson, options);

		this.decoders = {
			items: create_collection_decoder(
				() => this.items.clear(),
				(json) => this.add(json)
			)
		};

		// Initialize explicitly after all properties are defined
		this.init();
	}

	/**
	 * Adds a chat. Without a `name` it gets a unique default one that
	 * auto-naming may replace; a given `name` is kept unless `json.autoname`
	 * says otherwise. `show` opens its tab, pinned — a chat made on purpose.
	 */
	add(json?: ChatJsonInput, show?: boolean): Chat {
		const j = !json?.name
			? { ...json, name: this.generate_unique_name('new chat') }
			: { autoname: false, ...json };
		const chat = new Chat({ app: this.app, json: j });
		return this.add_chat(chat, show);
	}

	generate_unique_name(base_name: string = 'new chat'): string {
		return get_unique_name(base_name, this.items_by_name);
	}

	add_chat(chat: Chat, show?: boolean): Chat {
		this.items.add(chat);
		if (show) this.show(chat.id, true);
		return chat;
	}

	/**
	 * Duplicates `chat` with a unique name and fresh, empty threads for the same
	 * models — no threads or turns are shared with the original. The duplicate's
	 * selected thread mirrors the original's by position, and it inherits
	 * `autoname`, so auto-naming leaves its name alone unless the original's
	 * was still a default one.
	 * Threads whose model can't be found are skipped.
	 *
	 * @param chat - the chat to duplicate
	 * @returns the new chat, unselected
	 */
	duplicate(chat: Chat): Chat {
		const now = get_datetime_now();
		const new_chat = this.add_chat(
			chat.clone({
				name: this.generate_unique_name(to_duplicate_base_name(chat.name, this.items_by_name)),
				created: now,
				updated: now,
				thread_ids: [],
				selected_thread_id: null
			})
		);
		const { threads, selected_thread } = chat;
		for (const thread of threads) {
			if (thread.model) new_chat.add_thread(thread.model, thread === selected_thread);
		}
		return new_chat;
	}

	/** Adds chats, opening no tab — a chat shows when something opens it. */
	add_many(chats_json: Array<ChatJsonInput>): Array<Chat> {
		const chats = chats_json.map((json) => new Chat({ app: this.app, json }));
		this.items.add_many(chats);
		return chats;
	}

	/**
	 * Removes a chat, along with its threads unless another chat still has them —
	 * which cancels their in-flight completions and removes their turns' parts.
	 */
	remove(id: Uuid): void {
		this.remove_many([id]);
	}

	/**
	 * Removes chats — see `remove`.
	 *
	 * @returns the number of chats removed
	 */
	remove_many(ids: Array<Uuid>): number {
		const thread_ids: Array<Uuid> = [];
		for (const id of ids) {
			const chat = this.items.by_id.get(id);
			if (chat) thread_ids.push(...chat.thread_ids);
		}

		const removed_count = this.items.remove_many(ids);
		for (const id of ids) this.app.editor.remove_address({ kind: 'chat', id });
		this.app.threads.remove_unreferenced(thread_ids);

		return removed_count;
	}

	/**
	 * Shows a chat in a tab of the active group (`tab_open`), a preview unless
	 * `permanent`, and asks its input for the focus.
	 */
	show(chat_id: Uuid, permanent = false): void {
		this.app.intents.tab_open({ tab: { kind: 'chat', id: chat_id }, permanent });
		this.app.ui.pending_element_to_focus_key = chat_id;
	}

	reorder_chats(from_index: number, to_index: number): void {
		this.items.indexes.manual_order = to_reordered_list(this.ordered_items, from_index, to_index);
	}

	/**
	 * Toggles the visibility of sort controls in the chats list.
	 */
	toggle_sort_controls(value = !this.show_sort_controls): void {
		this.show_sort_controls = value;
	}

	// TODO @many refactor with db
	chat_templates = $state.raw(chat_template_defaults);
	get_template_by_id(id: string): ChatTemplate | undefined {
		return this.chat_templates.find((t) => t.id === id);
	}
	get_default_template(): ChatTemplate {
		const template = this.chat_templates[0];
		if (!template) {
			throw new Error('No chat templates available');
		}
		return template;
	}
}

/**
 * Gets the base name to number a duplicate from, so duplicating `my chat 2`
 * yields `my chat 3` rather than `my chat 2 2`. The numeric suffix is only
 * stripped when the base name is itself an existing chat, so names that merely
 * end in a number (like `gpt 4`) are kept whole.
 *
 * @param name - the name of the chat being duplicated
 * @param existing_names - the names of existing chats
 * @returns the base name for `get_unique_name`
 */
export const to_duplicate_base_name = (
	name: string,
	existing_names: { has: (name: string) => boolean }
): string => {
	if (!name) return 'new chat';
	const base = name.replace(/ \d+$/, '');
	return base !== name && existing_names.has(base) ? base : name;
};
