/**
 * The libghostty-vt binding's own error classes.
 *
 * Argument errors the C ABI can't represent — a column count that doesn't fit
 * its `uint16_t`, a fractional size — are `RangeError`s thrown before any call.
 *
 * @module
 */

/**
 * The wasm module can't be loaded, or can't do what a handle made from it
 * needs. The message says why.
 *
 * - Loading throws it for an unsuccessful `Response`, bytes that don't
 *   compile, or a module that isn't libghostty-vt or disagrees with its own
 *   manifest.
 * - `GhosttyKeyEncoder` and `GhosttyRenderState` throw it when the module was
 *   built without the feature they need (`input_encode`, `render_state`).
 * - `GhosttyRenderState` also throws it on a big-endian host, and from an
 *   update whose rows end before the row count the library gave.
 */
export class GhosttyLoadError extends Error {
	override name = 'GhosttyLoadError';
}

/**
 * The module's type manifest (`ghostty_type_json()`) is missing an entry the
 * binding reads, or has it in another shape, such as an unknown schema version,
 * an ABI other than little-endian wasm32, an enum value that isn't a number, a
 * struct field without an offset. The message names the entry.
 */
export class GhosttyManifestError extends Error {
	override name = 'GhosttyManifestError';
}

/**
 * A libghostty-vt call failed: it returned a `GhosttyResult` other than
 * success, or `GhosttyMemory` couldn't allocate, which it reports as
 * `OUT_OF_MEMORY`.
 */
export class GhosttyResultError extends Error {
	override name = 'GhosttyResultError';

	/**
	 * The export that failed, such as `ghostty_terminal_new`, sometimes with
	 * the key it was given: `ghostty_terminal_get(TITLE)`.
	 */
	readonly call: string;
	/** The `GhosttyResult` value. */
	readonly result_code: number;
	/**
	 * The result's name from the manifest without its prefix, such as
	 * `INVALID_VALUE`, or `UNKNOWN` for a code the manifest doesn't list.
	 */
	readonly result_name: string;

	constructor(call: string, result_code: number, result_name: string) {
		super(`${call} failed: ${result_name} (${result_code})`);
		this.call = call;
		this.result_code = result_code;
		this.result_name = result_name;
	}
}

/**
 * A handle was used after `dispose()` freed it. Thrown instead of passing the
 * freed pointer to the library.
 */
export class GhosttyDisposedError extends Error {
	override name = 'GhosttyDisposedError';
}

/**
 * `write`, `resize`, `dispose`, `set_effect`, or `encode_paste` was called on
 * a `GhosttyTerminal` in the middle of its own `write` or `resize`, from an
 * effect handler. The library isn't reentrant and doesn't check, so the
 * binding refuses.
 */
export class GhosttyReentrancyError extends Error {
	override name = 'GhosttyReentrancyError';
}

/**
 * An effect handler threw while the library was calling it. The binding
 * catches the exception inside the callback, lets the library call finish, and
 * then throws this from the `GhosttyTerminal.write` or `resize` that made it,
 * with the first exception as its `cause`. All of a write's output was written.
 *
 * When the instance was poisoned during the call, the method throws
 * `GhosttyPoisonedError` instead, or the exception that escaped its own call
 * into the module.
 */
export class GhosttyEffectError extends Error {
	override name = 'GhosttyEffectError';

	/** The effect whose handler threw first, such as `write_pty`. */
	readonly effect: string;
	/**
	 * How many handler calls threw during the one method call, the first
	 * included. The later exceptions are dropped.
	 */
	readonly thrown_count: number;

	constructor(effect: string, cause: unknown, thrown_count: number) {
		const more = thrown_count > 1 ? ` (and ${thrown_count - 1} more handler calls threw)` : '';
		super(`the ${effect} effect handler threw${more}: ${to_thrown_message(cause)}`, { cause });
		this.effect = effect;
		this.thrown_count = thrown_count;
	}
}

/**
 * A thrown value as text for an error message: an `Error`'s `message`, else the
 * value coerced to a string. Never throws: a value with no usable message, such
 * as `Object.create(null)` or one whose `toString` throws, gives
 * `'a value that has no message'`.
 */
export const to_thrown_message = (value: unknown): string => {
	try {
		// `message` is typed a string, but a subclass or a getter can make it anything
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion
		return value instanceof Error ? String(value.message) : String(value);
	} catch {
		return 'a value that has no message';
	}
};

/**
 * An exception escaped an earlier call into the libghostty-vt instance (a
 * trap, or the JS stack running out), so nothing on it can be trusted, and
 * every later call is refused before it enters wasm (`GhosttyVt.poisoned`).
 * The escaped exception is this error's `cause`. To go on, load a fresh
 * instance, from the same compiled module if it's kept.
 */
export class GhosttyPoisonedError extends Error {
	override name = 'GhosttyPoisonedError';

	/**
	 * The call that threw this: a method or constructor of the binding, such as
	 * `GhosttyTerminal.write`, or an export, such as `ghostty_paste_encode`. It
	 * was refused, unless it's the `write` or `resize` during which the instance
	 * was poisoned.
	 */
	readonly call: string;
	/** The export the first exception escaped from. */
	readonly escaped_call: string;

	constructor(call: string, escaped_call: string, cause: unknown) {
		super(
			`${call} refused: an exception escaped ${escaped_call} earlier (${to_thrown_message(cause)}), so the libghostty-vt instance is in an undefined state — load a fresh one`,
			{ cause }
		);
		this.call = call;
		this.escaped_call = escaped_call;
	}
}
