import type { AsyncStatus } from '@fuzdev/fuz_util/async.ts';
import type { JsonrpcRequestId } from '@fuzdev/fuz_app/http/jsonrpc.ts';

import type { Frontend } from './frontend.svelte.ts';
import type { Capability } from './capabilities.svelte.ts';
import type { ProviderName, ProviderStatus } from './provider_types.ts';

export interface ProviderCapabilityOptions {
	app: Frontend;
	name: ProviderName;
}

/**
 * Whether one provider is available, derived from
 * `app.lookup_provider_status(name)`. Not a Cell, since it persists nothing.
 * One instance per `ProviderName` lives in `Capabilities.providers`.
 */
export class ProviderCapability implements Capability<null | undefined> {
	readonly app: Frontend;
	readonly name: ProviderName;
	readonly message_id: JsonrpcRequestId | null = null;

	// `$derived.by` (not bare `$derived`) so the `this.app`/`this.name` reads
	// sit inside a closure: field initializers run before the constructor
	// body assigns them, and TS flags an eager read as use-before-init.
	/** Latest backend status for this provider, `null` if none was loaded. */
	readonly #status: ProviderStatus | null = $derived.by(() =>
		this.app.lookup_provider_status(this.name)
	);

	readonly status: AsyncStatus = $derived(
		!this.#status ? 'initial' : this.#status.available ? 'success' : 'failure'
	);
	/** `null` when available, otherwise `undefined`. */
	readonly data: null | undefined = $derived(this.#status?.available ? null : undefined);
	readonly error_message: string | null = $derived(
		this.#status && !this.#status.available ? this.#status.error : null
	);
	readonly updated: number | null = $derived(this.#status?.checked_at ?? null);

	constructor(options: ProviderCapabilityOptions) {
		this.app = options.app;
		this.name = options.name;
	}

	/** Checks availability (`check`) unless a status is already loaded. */
	async init_check(): Promise<void> {
		if (this.status !== 'initial') return;
		await this.check();
	}

	/**
	 * Checks availability by loading the provider's status from the backend.
	 * When the backend is unavailable it only logs, and a failed request isn't
	 * reported here. Either way `status` stays as it was. It's never `pending`,
	 * even while a check is under way.
	 */
	async check(): Promise<void> {
		if (!this.app.capabilities.backend_available) {
			console.log(`[capabilities] skipping ${this.name} check: backend unavailable`);
			return;
		}
		await this.app.api.provider_load_status({ provider_name: this.name, reload: true });
	}
}
