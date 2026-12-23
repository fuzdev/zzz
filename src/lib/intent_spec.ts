import type { ActionSpecUnion, LocalCallActionSpec } from '@fuzdev/fuz_app/actions/action_spec.ts';
import { DEV } from 'esm-env';
import { untrack } from 'svelte';

import type { FrontendActionsApi, LocalCallActionMethod } from './action_metatypes.ts';

/**
 * How an intent can be taken back:
 *
 * - `layout` (close or move a tab, toggle a panel) — for undo, which isn't built yet
 * - `navigation` (open or select a tab, show a view) — by the browser's back and
 *   forward, since a change of the URL it makes is a new history entry
 *   (`Frontend.take_location_push`)
 * - `none` — neither, such as a save, a rename, or the palette's toggle
 */
export type IntentHistory = 'layout' | 'navigation' | 'none';

/**
 * A UI intent: a user's action at the grain of open, close, move, select,
 * run, save — never a keystroke, cursor, scroll, or pointer move. Every
 * driver (a click, a shortcut, a test) calls the same spec through
 * `app.intents`.
 *
 * A `local_call` spec with three fields fuz_app doesn't know. Specs declare
 * `satisfies IntentActionSpec`, since the base type's excess-property check
 * would refuse them.
 *
 * Most intents are sync: the handler applies the change before the call
 * returns, and an expected no-op (the tab is already gone) is reported in the
 * output. Input it refuses, such as a view tab's `id` of the wrong form, throws.
 *
 * An intent that waits on the daemon or the disk, such as `path_open`, is
 * `async`: it returns a `Result`, and is recorded when it settles. An
 * expected failure (the daemon refused the path) is the `Result`'s error,
 * recorded `failed` with its message. `file_save` reports a blocked or failed
 * save in its output instead (`not_saved`).
 */
export interface IntentActionSpec extends LocalCallActionSpec {
	/**
	 * What the intent is called in the UI — the command palette's entry,
	 * lowercase like the rest of zzz's UI text. A palette entry that binds an
	 * input may name itself more precisely (`palette_commands.ts`).
	 */
	readonly label: string;
	/**
	 * Bumped when the input's meaning changes, so a buffered or persisted entry
	 * can't be replayed against the wrong shape.
	 */
	readonly version: number;
	readonly history: IntentHistory;
}

/** The typed intents surface, `app.intents`. */
export type FrontendIntentsApi = Pick<FrontendActionsApi, LocalCallActionMethod>;

/** The typed RPC surface, `app.api` — every action but the intents. */
export type FrontendRpcApi = Omit<FrontendActionsApi, LocalCallActionMethod>;

/**
 * Wraps the intents client so every call runs untracked: an intent is a
 * user's action, never a derivation, so neither its handler's reads nor the
 * recent-intents record may become dependencies of an `$effect` that calls
 * it (`nav_toggle()` reads the flag it flips, and would loop one).
 *
 * Also warns in development when an intent is called while another runs:
 * a handler changes state through cell methods, never `app.intents`, or one
 * gesture would land in the recent intents twice, inner call first. An async
 * handler is covered only up to its first `await`.
 */
export const create_untracked_intents = <T extends object>(intents: T): T => {
	let depth = 0;
	return new Proxy(intents, {
		get: (target, key, receiver) => {
			const value: unknown = Reflect.get(target, key, receiver);
			if (typeof value !== 'function') return value;
			return (...args: Array<unknown>): unknown => {
				if (DEV && depth > 0) {
					console.warn(
						`[intents] \`${String(key)}\` called inside another intent's handler — call cell methods there instead`
					);
				}
				depth++;
				try {
					return untrack(() => (value as (...a: Array<unknown>) => unknown)(...args));
				} finally {
					depth--;
				}
			};
		}
	});
};

/**
 * Whether `spec` is an intent. Every `local_call` spec in zzz must be one, since
 * `FrontendIntentsApi` and `FrontendRpcApi` split the methods by that kind.
 */
export const is_intent_action_spec = (spec: ActionSpecUnion): spec is IntentActionSpec =>
	spec.kind === 'local_call' &&
	typeof (spec as Partial<IntentActionSpec>).label === 'string' &&
	typeof (spec as Partial<IntentActionSpec>).version === 'number' &&
	typeof (spec as Partial<IntentActionSpec>).history === 'string';
