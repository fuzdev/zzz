import { SvelteMap } from 'svelte/reactivity';
import type { AsyncStatus } from '@fuzdev/fuz_util/async.ts';
import {
	DEFAULT_BACKOFF_FACTOR,
	DEFAULT_HEARTBEAT_INTERVAL,
	DEFAULT_RECONNECT_DELAY,
	DEFAULT_RECONNECT_DELAY_MAX,
	FrontendWebsocketClient,
	socket_status_to_async_status,
	type FrontendWebsocketHeartbeatOptions,
	type SocketMessageHandler,
	type SocketErrorHandler
} from '@fuzdev/fuz_app/actions/socket.svelte.ts';
import type { WebsocketRpcConnection } from '@fuzdev/fuz_app/actions/transports_ws.ts';
import type { JsonrpcRequestId } from '@fuzdev/fuz_app/http/jsonrpc.ts';
import { UNKNOWN_ERROR_MESSAGE } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';
import { create_uuid, type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { to_error_message } from '@fuzdev/fuz_util/error.ts';

import {
	DEFAULT_AUTO_RECONNECT,
	HEARTBEAT_INTERVAL_BOUNDS,
	RECONNECT_DELAY_BOUNDS,
	to_bounded_ms
} from './socket_helpers.ts';
import type { Frontend } from './frontend.svelte.ts';

/**
 * How soon after `Socket.reconnect_revoked` reopened a socket another
 * revocation counts as a repeat, in ms, so that the next reopen waits.
 */
const REVOKED_REOPEN_WINDOW = 30_000;

export interface SocketOptions {
	app: Frontend;
}

/** Queued message that couldn't be sent immediately. */
export interface QueuedMessage {
	id: Uuid;
	data: any;
	created: number;
}

/** A queued message whose retry failed. */
export interface FailedMessage extends QueuedMessage {
	failed: number;
	reason: string;
}

/**
 * Wraps `FrontendWebsocketClient` with zzz-specific concerns: a
 * retryable fire-and-forget send queue (distinct from fuz_app's
 * request-level durable queue), URL input tracking, and a mapping from
 * fuz_app's `SocketStatus` onto zzz's `AsyncStatus`. Plain reactive class
 * — not a Cell. Implements `WebsocketRpcConnection` so it can back
 * `FrontendWebsocketTransport`.
 *
 * The millisecond settings coerce and clamp on assignment
 * (`HEARTBEAT_INTERVAL_BOUNDS`, `RECONNECT_DELAY_BOUNDS`) since form inputs
 * can hand over strings or empty values; a non-numeric write is ignored.
 */
export class Socket implements WebsocketRpcConnection {
	readonly app: Frontend;

	url_input: string = $state.raw('');
	#heartbeat_interval: number = $state.raw(DEFAULT_HEARTBEAT_INTERVAL);
	#reconnect_delay: number = $state.raw(DEFAULT_RECONNECT_DELAY);
	#reconnect_delay_max: number = $state.raw(DEFAULT_RECONNECT_DELAY_MAX);
	#auto_reconnect: boolean = $state.raw(DEFAULT_AUTO_RECONNECT);

	/**
	 * Heartbeat idle interval in ms, clamped to `HEARTBEAT_INTERVAL_BOUNDS`.
	 * The client keeps its receive timeout at least twice this
	 * (`resolve_heartbeat_receive_timeout`).
	 *
	 * Assigning applies it at once, restarting the live timer.
	 */
	get heartbeat_interval(): number {
		return this.#heartbeat_interval;
	}
	set heartbeat_interval(value: number) {
		const interval = to_bounded_ms(value, HEARTBEAT_INTERVAL_BOUNDS);
		if (interval === null) return;
		this.#heartbeat_interval = interval;
		this.#client?.set_heartbeat(this.#heartbeat_policy());
	}

	/**
	 * Base reconnect delay in ms, clamped to `RECONNECT_DELAY_BOUNDS`. Assigning
	 * applies it at once: a pending reconnect's wait is shortened when the new
	 * policy's is shorter, and never extended.
	 */
	get reconnect_delay(): number {
		return this.#reconnect_delay;
	}
	set reconnect_delay(value: number) {
		const delay = to_bounded_ms(value, RECONNECT_DELAY_BOUNDS);
		if (delay === null) return;
		this.#reconnect_delay = delay;
		this.apply_reconnect_policy();
	}
	/** Cap on the reconnect backoff in ms, clamped and applied as `reconnect_delay` is. */
	get reconnect_delay_max(): number {
		return this.#reconnect_delay_max;
	}
	set reconnect_delay_max(value: number) {
		const delay_max = to_bounded_ms(value, RECONNECT_DELAY_BOUNDS);
		if (delay_max === null) return;
		this.#reconnect_delay_max = delay_max;
		this.apply_reconnect_policy();
	}
	/**
	 * Whether the client reconnects on its own when the connection drops. Turning
	 * it off cancels a pending reconnect. Turning it on doesn't start one: it takes
	 * effect from the next drop.
	 */
	get auto_reconnect(): boolean {
		return this.#auto_reconnect;
	}
	set auto_reconnect(value: boolean) {
		this.#auto_reconnect = value;
		this.apply_reconnect_policy();
	}

	#client: FrontendWebsocketClient | null = $state.raw(null);

	#client_message_unsubscribe: (() => void) | null = null;
	#client_error_unsubscribe: (() => void) | null = null;

	/** When `reconnect_revoked` last reopened the socket, on `performance.now`'s clock. */
	#revoked_reopened_at: number | null = null;
	/** Revocations in a row that each came soon after a reopen. */
	#revoked_repeats = 0;
	#revoked_reopen_timeout: ReturnType<typeof setTimeout> | null = null;

	message_queue: Array<QueuedMessage> = $state([]);
	failed_messages: SvelteMap<string, FailedMessage> = new SvelteMap();

	#message_handlers: Set<SocketMessageHandler> = new Set();
	#error_handlers: Set<SocketErrorHandler> = new Set();

	readonly ws: WebSocket | null = $derived(this.#client?.ws ?? null);
	readonly url: string | null = $derived(this.#client?.url ?? null);
	readonly reconnect_count: number = $derived(this.#client?.reconnect_count ?? 0);
	readonly current_reconnect_delay: number = $derived(this.#client?.current_reconnect_delay ?? 0);
	readonly last_connect_time: number | null = $derived(this.#client?.last_connect_time ?? null);
	/**
	 * Epoch ms of the current client's last frame sent — requests,
	 * notifications, heartbeats, and cancels alike. `null` before its first send,
	 * and when there is no client.
	 */
	readonly last_send_time: number | null = $derived(this.#client?.last_send_time ?? null);
	/**
	 * Epoch ms of the current client's last frame received — responses (error
	 * responses and heartbeat replies included), notifications, and requests.
	 * `null` before its first receive, and when there is no client.
	 */
	readonly last_receive_time: number | null = $derived(this.#client?.last_receive_time ?? null);
	/**
	 * Epoch ms of the current client's last close, `0` before one. Not a count: it's
	 * the key that restarts the progress bar of a reconnect wait.
	 */
	readonly reconnect_attempt: number = $derived(this.#client?.last_close_time ?? 0);
	readonly is_reconnect_pending: boolean = $derived(this.#client?.status === 'reconnecting');

	/**
	 * Whether the server closed the socket with `WS_CLOSE_SESSION_REVOKED` —
	 * terminal for this client. Usually the session is gone, but not always
	 * (see `reconnect_revoked`).
	 */
	readonly revoked: boolean = $derived(this.#client?.revoked ?? false);

	/**
	 * Whether the server closed the socket with `WS_CLOSE_CONNECTION_LIMIT`,
	 * to admit a newer connection on the account. Closed until the next
	 * `connect()` (`disconnect()` drops the client and the flag with it);
	 * anything that reconnects on `initial` must check this first —
	 * `status` reads `initial` here, and reconnecting unasked would close a
	 * newer socket in turn.
	 */
	readonly superseded: boolean = $derived(this.#client?.superseded ?? false);

	readonly status: AsyncStatus = $derived(
		socket_status_to_async_status(this.#client?.status ?? 'initial', this.revoked)
	);

	readonly connected: boolean = $derived(this.#client?.connected ?? false);
	/** Whether the underlying client is opening on its own (`FrontendWebsocketClient.will_reconnect`). */
	readonly will_reconnect: boolean = $derived(this.#client?.will_reconnect ?? false);
	readonly open: boolean = $derived(this.connected);
	readonly can_send: boolean = $derived(this.connected);
	readonly queued_message_count: number = $derived(this.message_queue.length);
	readonly failed_message_count: number = $derived(this.failed_messages.size);

	readonly connection_duration: number | null = $derived.by(() =>
		this.connected && this.last_connect_time
			? Math.max(0, this.app.time.now_ms - this.last_connect_time)
			: null
	);
	/**
	 * `connection_duration` rounded down to the `Time` tick interval (a minute by
	 * default), so it never overstates the time connected — `0` means less than one interval.
	 */
	readonly connection_duration_rounded: number | null = $derived.by(() =>
		this.connection_duration !== null
			? Math.floor(this.connection_duration / this.app.time.interval) * this.app.time.interval
			: null
	);

	constructor(options: SocketOptions) {
		this.app = options.app;
	}

	/**
	 * Opens a new client on `url_input`, which `url` replaces first unless it's
	 * `null`. Drops the current client, rejecting its unanswered requests. With no
	 * URL, logs an error and keeps the current client.
	 */
	connect(url: string | null = null): void {
		if (url !== null) {
			this.url_input = url;
		}
		const target_url = this.url_input;
		if (!target_url) {
			console.error('[socket] cannot connect: no URL provided');
			return;
		}

		this.#teardown_client();

		const client = new FrontendWebsocketClient(target_url, {
			reconnect: this.auto_reconnect
				? {
						delay: this.reconnect_delay,
						delay_max: this.reconnect_delay_max
					}
				: false,
			heartbeat: this.#heartbeat_policy()
		});

		this.#client_message_unsubscribe = client.add_message_handler((event) => {
			for (const handler of this.#message_handlers) {
				handler(event);
			}
		});
		this.#client_error_unsubscribe = client.add_error_handler((event) => {
			for (const handler of this.#error_handlers) {
				handler(event);
			}
		});

		this.#client = client;
		client.connect();
	}

	/**
	 * Drops the client, rejecting its unanswered requests. With `auto_reconnect` on,
	 * the next `send` opens a new one.
	 */
	disconnect(): void {
		this.#teardown_client();
	}

	/**
	 * Reconnect after the server closed the socket as revoked — a revoked
	 * client never reconnects on its own, so this replaces it with a fresh
	 * one. Call it after a session recheck, unless that found the session ended
	 * or another account's: some revocations close every socket of the account
	 * while leaving its sessions valid (an API-token revoke-all). After a recheck
	 * that couldn't tell, a session that did end has the new client's upgrade
	 * refused, so its reconnects keep failing.
	 *
	 * The first reopen is immediate. A socket revoked again within 30 seconds of
	 * one waits, longer each time, from `reconnect_delay` up to
	 * `reconnect_delay_max`, so a server that keeps closing it isn't met with a
	 * loop. A `connect` or `disconnect` meanwhile cancels the wait; calling this
	 * again leaves it as it is.
	 *
	 * @returns whether the socket was revoked, so it was reopened or a reopen waits
	 */
	reconnect_revoked(): boolean {
		if (!this.revoked) return false;
		if (this.#revoked_reopen_timeout !== null) return true;
		const repeated =
			this.#revoked_reopened_at !== null &&
			performance.now() - this.#revoked_reopened_at < REVOKED_REOPEN_WINDOW;
		this.#revoked_repeats = repeated ? this.#revoked_repeats + 1 : 0;
		if (!repeated) {
			this.#reopen_revoked();
			return true;
		}
		const delay = Math.min(
			this.reconnect_delay_max,
			this.reconnect_delay * DEFAULT_BACKOFF_FACTOR ** (this.#revoked_repeats - 1)
		);
		this.#revoked_reopen_timeout = setTimeout(() => {
			this.#revoked_reopen_timeout = null;
			this.#reopen_revoked();
		}, delay);
		return true;
	}

	#reopen_revoked(): void {
		this.#revoked_reopened_at = performance.now();
		this.connect();
	}

	#teardown_client(): void {
		if (this.#revoked_reopen_timeout !== null) {
			clearTimeout(this.#revoked_reopen_timeout);
			this.#revoked_reopen_timeout = null;
		}
		this.#client_message_unsubscribe?.();
		this.#client_message_unsubscribe = null;
		this.#client_error_unsubscribe?.();
		this.#client_error_unsubscribe = null;
		if (this.#client) {
			this.#client.disconnect();
			this.#client = null;
		}
	}

	/**
	 * `FrontendWebsocketClient.request` on the current client, which by default
	 * queues a request made while the socket is down. Rejects when there is no
	 * client (call `connect()` first).
	 */
	request(
		method: string,
		params?: unknown,
		options?: { signal?: AbortSignal; queue?: boolean; id?: JsonrpcRequestId }
	): Promise<unknown> {
		const client = this.#client;
		if (!client) {
			return Promise.reject(new Error('[socket] cannot request: no client (call connect first)'));
		}
		return client.request(method, params, options);
	}

	/**
	 * Fire-and-forget send. A message that can't go out now is queued until
	 * `retry_queued_messages` is called: connecting doesn't send it. With
	 * `auto_reconnect` on, queueing connects an idle socket (`status` `initial`)
	 * — except a `superseded` one.
	 *
	 * @returns whether it was sent, `false` when it was queued
	 */
	send(data: object): boolean {
		if (this.can_send && this.#client) {
			try {
				if (this.#client.send(data)) return true;
				this.#queue_message(data);
				return false;
			} catch (error) {
				console.error('[socket] error sending message:', error);
				this.#queue_message(data);
				return false;
			}
		}
		this.#queue_message(data);
		return false;
	}

	/**
	 * Sets `url_input` and, when connected, calls `connect`. A client still
	 * connecting or waiting to reconnect keeps its URL. Does nothing when `url` is
	 * already the client's.
	 */
	update_url(url: string): void {
		if (this.url === url) return;
		const was_connected = this.connected;
		this.url_input = url;
		if (was_connected) {
			this.connect();
		}
	}

	/**
	 * Sends every queued message, moving each that fails to `failed_messages`.
	 * Does nothing while disconnected.
	 */
	retry_queued_messages(): void {
		if (!this.can_send || this.message_queue.length === 0) return;

		const queue_copy = [...this.message_queue];
		this.message_queue = [];

		for (const message of queue_copy) {
			this.#process_queued_message(message);
		}
	}

	cancel_reconnect(): void {
		this.#client?.cancel_reconnect();
	}

	#heartbeat_policy(): FrontendWebsocketHeartbeatOptions {
		// the client raises its default receive timeout to fit the interval
		return { interval: this.#heartbeat_interval };
	}

	/**
	 * Push the current `auto_reconnect` / `reconnect_delay` /
	 * `reconnect_delay_max` fields to the underlying client. No-op when
	 * there is no client (next `connect()` picks them up from construction).
	 */
	apply_reconnect_policy(): void {
		this.#client?.set_reconnect(
			this.auto_reconnect
				? { delay: this.reconnect_delay, delay_max: this.reconnect_delay_max }
				: false
		);
	}

	add_message_handler(handler: SocketMessageHandler): () => void {
		this.#message_handlers.add(handler);
		return () => this.#message_handlers.delete(handler);
	}

	add_error_handler(handler: SocketErrorHandler): () => void {
		this.#error_handlers.add(handler);
		return () => this.#error_handlers.delete(handler);
	}

	#queue_message(data: object): void {
		const message: QueuedMessage = {
			id: create_uuid(),
			data,
			created: Date.now()
		};
		this.message_queue.push(message);

		// a superseded socket reads `initial` too, and only the user reopens it
		if (this.status === 'initial' && !this.superseded && this.auto_reconnect && this.url_input) {
			this.connect();
		}
	}

	#process_queued_message(message: QueuedMessage): void {
		if (!this.can_send || !this.#client) {
			this.message_queue.push(message);
			return;
		}

		try {
			if (!this.#client.send(message.data)) {
				this.#fail_message(message, this.#client.last_send_error?.message ?? 'send returned false');
			}
		} catch (error) {
			this.#fail_message(message, to_error_message(error, UNKNOWN_ERROR_MESSAGE));
		}
	}

	#fail_message(message: QueuedMessage, reason: string): void {
		this.failed_messages.set(message.id, {
			...message,
			failed: Date.now(),
			reason
		});
	}
}
