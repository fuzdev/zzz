// @slop Claude Sonnet 3.7

import type { Infer, InferInput } from '@fuzdev/fuz_schema/schema.ts';
import type { AsyncStatus } from '@fuzdev/fuz_util/async.ts';
import type { JsonrpcRequestId } from '@fuzdev/fuz_app/http/jsonrpc.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import type { DiskfileDirectoryPath } from './diskfile_types.ts';
import { ProviderCapability } from './provider_capability.svelte.ts';
import type { ProviderName } from './provider_types.ts';

// TODO namerbot capability, uses backend+(at least one provider) (or rethink its role in a bigger picture, not just names)

// TODO extract reusable stuff to make this generic

export const PING_HISTORY_MAX = 6;

export const CapabilitiesJson = cell_json_schema({}, 'Capabilities');
export type CapabilitiesJson = Infer<typeof CapabilitiesJson>;
export type CapabilitiesJsonInput = InferInput<typeof CapabilitiesJson>;

/** One capability's state. Read `status` for whether it's available, not `data`. */
export interface Capability<T> {
	name: string;
	/** Details of the capability, `null` or `undefined` when there are none. */
	data: T;
	/** `success` when available, `failure` when not, `pending` while checking or connecting. */
	status: AsyncStatus;
	// TODO maybe rename to `request_id` as it's used elsewhere?
	/** The id of the last ping, on `backend`. Always `null` on the others. */
	message_id: JsonrpcRequestId | null;
	error_message: string | null;
	/**
	 * Epoch milliseconds: the last check of the backend or a provider, the
	 * websocket's last connect, or when the filesystem's state was last derived.
	 */
	updated: number | null;
}

export interface PingData {
	ping_id: JsonrpcRequestId;
	/** Whether the ping settled, by a reply or a failure. */
	completed: boolean;
	sent_time: number;
	received_time: number | null;
	/** In milliseconds, `null` while the ping is pending or when it failed. */
	round_trip_time: number | null;
}

export interface ServerCapabilityData {
	// TODO think about a special endpoint that isn't `ping` with more info, maybe in .well-known as a json file - server.json?
	// name: string;
	// version: string;
	round_trip_time: number;
}

export interface WebsocketCapabilityData {
	url: string | null;
	connected: boolean;
	reconnect_count: number;
	last_connect_time: number | null;
	last_send_time: number | null;
	last_receive_time: number | null;
	connection_duration: number | null;
	pending_pings: number;
}

export interface FilesystemCapabilityData {
	zzz_dir: DiskfileDirectoryPath | null | undefined;
	scoped_dirs: ReadonlyArray<DiskfileDirectoryPath>;
}

/**
 * What the app can reach: the backend, its websocket and filesystem, and each
 * AI provider.
 */
export class Capabilities extends Cell<typeof CapabilitiesJson> {
	backend: Capability<ServerCapabilityData | null | undefined> = $state.raw({
		name: 'backend',
		data: undefined,
		status: 'initial',
		message_id: null,
		error_message: null,
		updated: null
	});

	/**
	 * The websocket capability, derived from `app.socket`. Its `data` is
	 * `undefined` while the status is `initial`.
	 */
	readonly websocket: Capability<WebsocketCapabilityData | null | undefined> = $derived.by(() => {
		const { socket } = this.app;
		const { status } = socket;

		const data =
			status === 'initial'
				? undefined
				: {
						url: socket.url,
						connected: socket.connected,
						reconnect_count: socket.reconnect_count,
						last_connect_time: socket.last_connect_time,
						last_send_time: socket.last_send_time,
						last_receive_time: socket.last_receive_time,
						connection_duration: socket.connection_duration,
						pending_pings: this.pending_ping_count
					};

		return {
			name: 'websocket',
			data,
			status,
			message_id: null,
			error_message: null, // Socket doesn't expose error messages directly
			updated: data?.last_connect_time ?? null
		};
	});

	/**
	 * The filesystem capability. It's a `failure` while `app.session_status` is
	 * `failure`, otherwise mirrors the backend's status until that is `success`, and
	 * then depends on `app.zzz_dir`. Its `data` is `undefined` unless the status is `success`.
	 */
	readonly filesystem: Capability<FilesystemCapabilityData | null | undefined> = $derived.by(() => {
		const { zzz_dir, scoped_dirs, session_status, session_error } = this.app;
		let status: AsyncStatus;
		let error_message: string | null = null;

		if (session_status === 'failure') {
			// the session hasn't loaded (or failed to apply) — `load_session` is retrying
			status = 'failure';
			error_message = `session failed to load: ${session_error ?? 'unknown error'}`;
		} else if (this.backend.status !== 'success') {
			// Server is not available, so mirror its status
			status = this.backend.status;
		} else {
			// TODO hacky, should be explicit
			if (zzz_dir === undefined) {
				status = 'initial';
			} else if (zzz_dir === null) {
				status = 'pending';
			} else if (zzz_dir === '') {
				status = 'failure';
			} else {
				status = 'success';
			}
		}

		return {
			name: 'filesystem',
			data: status === 'success' ? { zzz_dir, scoped_dirs } : undefined,
			status,
			message_id: null,
			error_message,
			updated: Date.now()
		};
	});

	readonly providers: Record<ProviderName, ProviderCapability>;

	/** Pending and settled pings, newest first, at most `PING_HISTORY_MAX`. */
	pings: Array<PingData> = $state([]);

	/**
	 * The round trip in milliseconds of the newest ping that has settled, `null`
	 * when that ping failed or none has settled.
	 */
	readonly latest_ping_time: number | null = $derived(
		this.pings.find((p) => p.completed)?.round_trip_time ?? null
	);

	readonly pending_ping_count: number = $derived(this.pings.filter((p) => !p.completed).length);

	/**
	 * Whether the backend is available, `undefined` before the first check and
	 * `null` while checking. Pinging an available backend again keeps it `true`.
	 */
	readonly backend_available: boolean | null | undefined = $derived(
		this.backend.data === undefined
			? undefined
			: this.backend.status === 'pending'
				? null
				: this.backend.status === 'success' && this.backend.data !== null
	);

	/**
	 * Whether the filesystem is available, `undefined` while the status of
	 * `filesystem` is `initial` and `null` while it's `pending`.
	 */
	readonly filesystem_available: boolean | null | undefined = $derived(
		this.filesystem.status === 'initial'
			? undefined
			: this.filesystem.status === 'pending'
				? null
				: this.filesystem.status === 'success'
	);

	constructor(options: CellOptions<typeof CapabilitiesJson>) {
		super(CapabilitiesJson, options);
		this.providers = {
			claude: new ProviderCapability({ app: this.app, name: 'claude' }),
			chatgpt: new ProviderCapability({ app: this.app, name: 'chatgpt' }),
			gemini: new ProviderCapability({ app: this.app, name: 'gemini' })
		};
		this.init();
	}

	/** Checks the backend, only if its status is still `initial`. */
	async init_backend_check(): Promise<void> {
		if (this.backend.status !== 'initial') {
			return;
		}
		await this.check_backend();
	}

	/** Pings the backend, updating `backend`. */
	async check_backend(): Promise<void> {
		await this.app.api.ping();
	}

	// TODO refactor maybe to a `Pings` class
	handle_ping_sent(request_id: JsonrpcRequestId): void {
		const new_ping: PingData = {
			ping_id: request_id,
			completed: false,
			sent_time: Date.now(),
			received_time: null,
			round_trip_time: null
		};

		this.pings = [new_ping, ...this.pings.slice(0, PING_HISTORY_MAX - 1)];

		// TODO @many maybe refactor to middleware or more sophisticated hooks? is spread across 3 methods called from 2 mutations
		// Once connected, keep showing the last result while re-pinging, to avoid
		// flickering — just track the new ping so its response updates the status
		if (this.backend.status === 'success') {
			this.backend = { ...this.backend, message_id: request_id };
			return;
		}
		this.backend = {
			name: 'backend',
			data: null,
			status: 'pending',
			message_id: request_id,
			error_message: null,
			updated: Date.now()
		};
	}

	// TODO @many refactor mutations
	handle_ping_received(ping_id: JsonrpcRequestId): void {
		const ping = this.pings.find((p) => p.ping_id === ping_id);
		if (!ping) {
			return;
		}

		const received_time = Date.now();

		ping.completed = true;
		ping.received_time = received_time;
		ping.round_trip_time = received_time - ping.sent_time;

		// TODO @many maybe refactor to middleware or more sophisticated hooks? is spread across 3 methods called from 2 mutations
		if (this.backend.message_id === ping_id) {
			this.backend = {
				name: 'backend',
				data: {
					round_trip_time: ping.round_trip_time
				},
				status: 'success',
				message_id: ping_id,
				error_message: null,
				updated: Date.now()
			};
		}
	}

	handle_ping_error(ping_id: JsonrpcRequestId, error_message: string): void {
		console.error(`[capabilities] [handle_ping_error] ping_id`, ping_id, error_message);

		// Mark the ping as completed (failed)
		const ping = this.pings.find((p) => p.ping_id === ping_id);
		if (ping) {
			ping.completed = true;
			ping.received_time = Date.now();
			ping.round_trip_time = null;
		}

		// TODO @many maybe refactor to middleware or more sophisticated hooks? is spread across 3 methods called from 2 mutations
		if (this.backend.message_id === ping_id) {
			this.backend = {
				name: 'backend',
				data: null,
				status: 'failure',
				message_id: ping_id,
				error_message,
				updated: Date.now()
			};
		}
	}
}
