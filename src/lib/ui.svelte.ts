import { tick } from 'svelte';
import { boolean, with_default, type Infer, type InferInput } from '@fuzdev/fuz_schema/schema.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';

export const UiJson = cell_json_schema(
	{
		show_palette: with_default(boolean, false),
		tutorial_for_database: with_default(boolean, true),
		tutorial_for_chats: with_default(boolean, true),
		tutorial_for_prompts: with_default(boolean, true),
		tutorial_for_diskfiles: with_default(boolean, true)
	},
	'Ui'
);
export type UiJson = Infer<typeof UiJson>;
export type UiJsonInput = InferInput<typeof UiJson>;

export interface UiOptions extends CellOptions<typeof UiJson> {}
export class Ui extends Cell<typeof UiJson> {
	show_palette: boolean = $state.raw()!;
	tutorial_for_database: boolean = $state.raw()!;
	tutorial_for_chats: boolean = $state.raw()!;
	tutorial_for_prompts: boolean = $state.raw()!;
	tutorial_for_diskfiles: boolean = $state.raw()!;

	// TODO revisit this API, maybe with an associated attachment?
	/**
	 * The key of the element asked to take the focus, `null` for none. A component
	 * given that key, such as a `ContentEditor`, takes the focus and clears it.
	 */
	pending_element_to_focus_key: string | number | null = $state.raw(null);

	/**
	 * Whether the sidebar takes the focus once it shows the view a gesture
	 * asked for — a rail click, a link, a palette go-to — whose own element
	 * may unmount with the view it leaves; `Sidebar` takes it and clears it.
	 * Showing the sidebar by chord or intent alone leaves the focus where it is.
	 */
	pending_sidebar_focus: boolean = $state.raw(false);

	/**
	 * Asks the element `key` names to take the focus once it mounts
	 * (`pending_element_to_focus_key`) — such as a tab's editor or terminal, by
	 * the tab's id — dropping the ask after this update if nothing took it, so a
	 * view with nothing to focus never pulls the focus in later.
	 */
	request_element_focus(key: string | number): void {
		this.pending_element_to_focus_key = key;
		void tick().then(() => {
			if (this.pending_element_to_focus_key === key) this.pending_element_to_focus_key = null;
		});
	}

	constructor(options: UiOptions) {
		super(UiJson, options);
		this.init();
	}

	/**
	 * Toggle the command palette's visibility. The `palette_toggle` intent's
	 * implementation — UI calls `app.intents.palette_toggle`, not this.
	 */
	toggle_palette(value: boolean = !this.show_palette): boolean {
		this.show_palette = value;
		return value;
	}
}
