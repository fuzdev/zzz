import { untrack } from 'svelte';

import type { IntentActionSpec } from './intent_spec.ts';

/** How many intents `RecentIntents` keeps. */
export const RECENT_INTENTS_LIMIT = 200;

export interface IntentCall {
	readonly method: string;
	readonly version: number;
	readonly input: unknown;
}

/**
 * One intent call, as `RecentIntents` keeps it. Its `input` is `null` when what
 * the caller passed failed the intent's schema.
 */
export interface RecentIntent extends IntentCall {
	/** Increasing per page, so entries order and key without a clock. */
	readonly seq: number;
	readonly history: IntentActionSpec['history'];
	/** When it finished, in ms since the epoch. */
	readonly at: number;
	readonly outcome: 'applied' | 'failed';
	/** The failure's message, `null` when it had none or the call was applied. */
	readonly error: string | null;
	// TODO layout undo: each layout intent produces its inverse from the state it changed
	/** The call that undoes this one. Always `null`: no intent produces one yet. */
	readonly inverse: IntentCall | null;
}

/**
 * The newest `limit` intent calls, in page memory alone.
 *
 * Kept apart from the `Actions` wire log: RPC traffic would evict intents
 * there, and a full `Action` cell per call costs more than an intent should.
 */
export class RecentIntents {
	readonly limit: number;

	/** Oldest first. */
	entries: ReadonlyArray<RecentIntent> = $state.raw([]);

	#seq = 0;

	constructor(limit: number = RECENT_INTENTS_LIMIT) {
		this.limit = limit;
	}

	/**
	 * Records a finished intent call. Untracked, so an intent called inside
	 * an `$effect` doesn't make it depend on the buffer it writes (the
	 * intents client also runs the whole call untracked).
	 *
	 * @mutates this.entries - appends the entry, dropping the oldest past `limit`
	 */
	record(
		spec: IntentActionSpec,
		input: unknown,
		outcome: RecentIntent['outcome'],
		error: string | null = null
	): RecentIntent {
		const entry: RecentIntent = {
			seq: ++this.#seq,
			method: spec.method,
			version: spec.version,
			history: spec.history,
			input,
			at: Date.now(),
			outcome,
			error,
			inverse: null
		};
		untrack(() => {
			const next = this.entries.length < this.limit ? this.entries.slice() : this.entries.slice(1);
			next.push(entry);
			this.entries = next;
		});
		return entry;
	}

	/** @mutates this.entries - empties it */
	clear(): void {
		this.entries = [];
	}
}
