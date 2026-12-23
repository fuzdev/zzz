import type { Infer, InferInput } from '@fuzdev/fuz_schema/schema.ts';
import { SvelteDate } from 'svelte/reactivity';
import { BROWSER } from 'esm-env';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';

/**
 * How far past each boundary ticks land, so a timer firing a hair early
 * (clock adjustments, timer coalescing) still reads the new minute.
 */
const TICK_SLACK_MS = 10;

/**
 * The longest `Time` interval, in milliseconds (just under 25 days): the largest
 * delay `setTimeout` takes — a longer one overflows and fires at once.
 */
export const TIME_INTERVAL_MAX = 2_147_483_647;

export const TimeJson = cell_json_schema({}, 'Time');
export type TimeJson = Infer<typeof TimeJson>;
export type TimeJsonInput = InferInput<typeof TimeJson>;

export interface TimeOptions extends CellOptions<typeof TimeJson> {
	/**
	 * Interval in milliseconds for updating `now`. The constructor throws unless
	 * it's positive and at most `TIME_INTERVAL_MAX`.
	 * Ticks land on local wall-clock multiples of it (see `Time.start`).
	 * @default 60_000
	 */
	interval?: number;

	/**
	 * Whether to automatically start the timer on initialization.
	 * @default true in browser, false otherwise
	 */
	autostart?: boolean;
}

/**
 * A reactive clock: `now` updates on a timer. The interval defaults to a
 * minute to limit reactive updates, so a finer display needs a shorter one.
 */
export class Time extends Cell<typeof TimeJson> {
	/** The default `interval`, in milliseconds. */
	static DEFAULT_INTERVAL = 60_000;

	/** The time as last set, first at construction and then by each `update_now`. Reactive. */
	readonly now: SvelteDate = new SvelteDate();
	readonly now_ms: number = $derived(this.now.getTime());

	/** The interval in milliseconds between time updates. Change it with `restart`. */
	get interval(): number {
		return this.#interval;
	}
	#interval: number = $state.raw(Time.DEFAULT_INTERVAL);

	running: boolean = $state.raw(false);

	#timer?: ReturnType<typeof setTimeout>;

	constructor(options: TimeOptions) {
		super(TimeJson, options);

		if (options.interval !== undefined) {
			validate_time_interval(options.interval);
			this.#interval = options.interval;
		}

		const autostart = options.autostart ?? BROWSER;
		if (autostart) {
			this.start();
		}

		this.init();
	}

	/**
	 * Starts the interval timer if it's not already running. Ticks land on
	 * local wall-clock multiples of `interval` — the top of each minute by
	 * default, the top of each local hour for an hour interval (even in a
	 * half-hour timezone) — so a displayed `h:mm` changes when the clock does
	 * instead of up to a full interval late. The UTC offset is read at each
	 * tick, so a DST change realigns the next one. An interval that doesn't
	 * divide a day evenly has no natural boundary, so its ticks land at an
	 * arbitrary phase.
	 *
	 * @returns `false` if it was already running
	 */
	start(): boolean {
		if (this.running) return false;

		this.update_now();
		this.#schedule();

		this.running = true;
		return true;
	}

	/**
	 * Sets the timer for the next tick — a `setTimeout` chain rather than
	 * `setInterval`, so each tick re-aligns to the boundary after timer drift or
	 * background-tab throttling.
	 */
	#schedule(): void {
		const now = Date.now();
		// local wall-clock ms — the offset is in minutes, positive west of UTC
		const local = now - new Date(now).getTimezoneOffset() * 60_000;
		const interval = this.#interval;
		const since_boundary = ((local % interval) + interval) % interval;
		this.#timer = setTimeout(
			() => {
				this.update_now();
				this.#schedule();
			},
			// a tick cut short by the cap lands just early, and the next one realigns
			Math.min(interval - since_boundary + TICK_SLACK_MS, TIME_INTERVAL_MAX)
		);
	}

	/**
	 * Stops the interval timer.
	 *
	 * @returns `false` if it wasn't running
	 */
	stop(): boolean {
		if (!this.running) return false;

		if (this.#timer) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}

		this.running = false;
		return true;
	}

	/**
	 * Restarts the interval timer, optionally with a new interval. Starts it if
	 * it was stopped.
	 *
	 * @throws Error when `interval` isn't a positive number of milliseconds
	 * up to `TIME_INTERVAL_MAX`
	 */
	restart(interval?: number): void {
		if (interval !== undefined) {
			validate_time_interval(interval);
			this.#interval = interval;
		}

		this.stop();
		this.start();
	}

	/** Sets `now` to `value`, in milliseconds since the epoch. The next tick stays where it was. */
	update_now(value = Date.now()): void {
		this.now.setTime(value);
	}

	/** Stops the interval timer too. */
	override dispose(): void {
		this.stop();
		super.dispose();
	}
}

/**
 * Validates a `Time` interval.
 *
 * @throws Error when `interval` isn't a positive number of milliseconds up to
 * `TIME_INTERVAL_MAX` — zero, negative, `NaN`, or too long for `setTimeout`
 */
const validate_time_interval = (interval: number): void => {
	if (!(interval > 0 && interval <= TIME_INTERVAL_MAX)) {
		throw new Error(
			`Time interval must be a positive number of milliseconds up to ${TIME_INTERVAL_MAX}, got ${interval}`
		);
	}
};
