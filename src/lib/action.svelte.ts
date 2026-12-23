// @slop Claude Opus 4

import { optional, type Infer, type InferInput } from '@fuzdev/fuz_schema/schema.ts';
import { ActionKind, type ActionSpecUnion } from '@fuzdev/fuz_app/actions/action_spec.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { ActionMethod } from './action_metatypes.ts';
import { ActionSpecs } from './action_collections.ts';
import { cell_json_schema } from './cell_types.ts';
import { ActionEventData } from '@fuzdev/fuz_app/actions/action_event_data.ts';
import type { ActionEvent } from '@fuzdev/fuz_app/actions/action_event.ts';
import { is_action_complete } from '@fuzdev/fuz_app/actions/action_event_helpers.ts';

import { bound_action_event_data } from './action_helpers.ts';

// TODO this isnt in action_types.ts because of circular dependencies, idk what pattern is best yet
export const ActionJson = cell_json_schema(
	{
		method: ActionMethod,
		action_event_data: optional(ActionEventData)
	},
	'Action'
);
export type ActionJson = Infer<typeof ActionJson>;
export type ActionJsonInput = InferInput<typeof ActionJson>;

export interface ActionOptions extends CellOptions<typeof ActionJson> {}

/** One action's entry in the actions log (`Actions`), following its `ActionEvent`. */
export class Action extends Cell<typeof ActionJson> {
	method: ActionMethod = $state.raw()!;

	// TODO maybe use a decoder to make this an `ActionEvent`
	/** The event's data, as `bound_action_event_data` bounds it. */
	action_event_data: ActionEventData | undefined = $state.raw();

	readonly spec: ActionSpecUnion = $derived.by(() => {
		const s = ActionSpecs[this.method] as ActionSpecUnion | undefined; // TODO refactor
		if (!s) throw new Error(`Missing action spec for method '${this.method}'`);
		return s;
	});

	readonly kind: ActionKind = $derived(this.spec.kind);

	readonly has_error = $derived(!!this.action_event_data?.error);

	/**
	 * Whether the action hasn't completed, `true` while it has no event data.
	 * It completes by failing in any phase, or by being handled in its last one.
	 */
	readonly pending = $derived.by(() => {
		if (!this.action_event_data) {
			return true;
		}

		return !is_action_complete(this.action_event_data);
	});

	/**
	 * Whether the event's step is `failed`. An error response that was handled
	 * doesn't count: `has_error` covers both.
	 */
	readonly failed = $derived(this.action_event_data?.step === 'failed');

	/** Whether the action completed with no error. */
	readonly success = $derived.by(() => {
		if (!this.action_event_data) {
			return false;
		}

		const { step, error } = this.action_event_data;

		return is_action_complete(this.action_event_data) && step === 'handled' && !error;
	});

	constructor(options: ActionOptions) {
		super(ActionJson, options);
		this.init();
	}

	// TODO @api temporary hacking this, rethink the reactivity/action_event usage with this class
	unlisten_to_action_event: (() => void) | undefined;
	action_event: ActionEvent | undefined;
	/**
	 * Mirrors each change of `action_event`'s data into `action_event_data` until
	 * the event completes, then stops listening and drops the event, so the full
	 * payloads it holds can be collected. The data it has already isn't mirrored
	 * until its next change.
	 *
	 * Stops listening to the previous event, if any.
	 *
	 * @returns stops listening, and drops the event
	 */
	listen_to_action_event(action_event: ActionEvent): () => void {
		this.unlisten_to_action_event?.();
		this.action_event = action_event;
		const unobserve = action_event.observe((new_data) => {
			this.action_event_data = bound_action_event_data(new_data);
			if (is_action_complete(new_data)) this.unlisten_to_action_event?.();
		});
		this.unlisten_to_action_event = () => {
			unobserve();
			this.unlisten_to_action_event = undefined;
			this.action_event = undefined;
		};
		return this.unlisten_to_action_event;
	}

	// TODO automatic cleanup with a cell API
	override dispose(): void {
		super.dispose();
		this.unlisten_to_action_event?.();
	}
}
