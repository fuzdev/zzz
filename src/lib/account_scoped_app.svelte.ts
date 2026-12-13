/**
 * The root layout's App lifecycle: one App per signed-in account, built once
 * the session is verified and its account known, and torn down when the
 * session ends or the account changes.
 *
 * The session cookie is the browser's, not the tab's: signing in as someone
 * else in another tab moves this tab's session to that account, and a recheck
 * that reads it (`AuthState.recheck_session`'s `changed`) or any later
 * `check_session` sets `AuthState.account` to it while `verified` stays true.
 * An App holds its account's workspaces, socket, caches, and drafts, so it
 * never carries over to another identity — the old one is disposed and a
 * fresh one built.
 *
 * @module
 */

export interface AccountScopedAppOptions<T> {
	/** Builds the App for `account_id`. */
	create: (account_id: string) => T;
	/** Tears an App down — called after it stops being `current`. */
	dispose: (app: T) => void;
}

/**
 * Holds the App of the account signed in, if any. `current` is reactive;
 * `sync` is the one place an App is built or disposed.
 */
export class AccountScopedApp<T> {
	/** The App of the account signed in, `undefined` while none is. */
	current: T | undefined = $state.raw();

	/** The account `current` was built for. */
	#account_id: string | null = null;

	readonly #create: (account_id: string) => T;
	readonly #dispose: (app: T) => void;

	constructor(options: AccountScopedAppOptions<T>) {
		this.#create = options.create;
		this.#dispose = options.dispose;
	}

	/**
	 * Brings `current` in line with the session: disposes an App built for
	 * an account other than the one signed in (no session, or another
	 * account), then builds one for the account signed in when there's none.
	 * A verified session whose account isn't known yet (a login, bootstrap,
	 * or signup sets `verified` and clears the account until its
	 * `check_session` lands) has no App: it would be built for no one, and
	 * one built for the previous account is disposed.
	 *
	 * @param verified - `AuthState.verified`
	 * @param account_id - `AuthState.account?.id`
	 * @mutates `this` - `current` disposed and replaced as the session requires
	 */
	sync(verified: boolean, account_id: string | null | undefined): void {
		const wanted = verified && account_id ? account_id : null;
		const old = this.current;
		if (old !== undefined && this.#account_id !== wanted) {
			this.current = undefined;
			this.#account_id = null;
			this.#dispose(old);
		}
		if (wanted !== null && this.current === undefined) {
			const created = this.#create(wanted);
			this.#account_id = wanted;
			this.current = created;
		}
	}
}
