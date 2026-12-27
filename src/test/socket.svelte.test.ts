// @vitest-environment jsdom

import { beforeEach, describe, test, vi, afterEach, assert } from 'vitest';
import {
	DEFAULT_CLOSE_CODE,
	DEFAULT_HEARTBEAT_INTERVAL
} from '@fuzdev/fuz_app/actions/socket.svelte.ts';
import {
	WS_CLOSE_CLIENT_HEARTBEAT_TIMEOUT,
	WS_CLOSE_CONNECTION_LIMIT,
	WS_CLOSE_SESSION_REVOKED
} from '@fuzdev/fuz_app/actions/transports.ts';
import {
	install_mock_websocket,
	type MockWebSocketInstall
} from '@fuzdev/fuz_app/testing/mock_websocket.ts';

import { Socket } from '#lib/socket.svelte.ts';
import { Frontend } from '#lib/frontend.svelte.ts';
import { HEARTBEAT_INTERVAL_BOUNDS, RECONNECT_DELAY_BOUNDS } from '#lib/socket_helpers.ts';

import { stub_app_api } from './api_test_helpers.ts';

/**
 * Reconnect, close-code backoff, and heartbeat are tested in fuz_app's
 * `FrontendWebsocketClient` suite — this file focuses on what the Socket
 * wrapper adds on top: fire-and-forget message queueing and URL input
 * tracking.
 */

const TEST_URLS = {
	BASE: 'ws://test.fuz.dev',
	ALTERNATE: 'ws://alternate.fuz.dev'
};

const TEST_MESSAGE = {
	BASIC: { method: 'test_action', params: 'test_data' }
};

describe('Socket', () => {
	let mocks: MockWebSocketInstall;
	let app: Frontend;

	beforeEach(() => {
		app = new Frontend();

		// Mock action API for testing
		stub_app_api(app, {
			ping: vi.fn()
		});

		// Stub time so connection_duration derivations don't depend on real clock.
		(app as any).time = {
			now_ms: Date.now(),
			interval: 1000
		};

		mocks = install_mock_websocket();
		vi.useFakeTimers();
	});

	afterEach(() => {
		mocks.restore();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	describe('Connection management', () => {
		test('connect creates WebSocket with provided URL', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);

			assert.ok(mocks.instances.length > 0);
			assert.strictEqual(mocks.instances[0]?.url, TEST_URLS.BASE);
			assert.strictEqual(socket.url, TEST_URLS.BASE);
			assert.strictEqual(socket.status, 'pending');
		});

		test('disconnect closes WebSocket with default close code', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			socket.disconnect();

			assert.strictEqual(mocks.last().close_code, DEFAULT_CLOSE_CODE);
			assert.isNull(socket.ws);
			assert.ok(!socket.open);
			// User-initiated disconnect resets the wrapper to 'initial'.
			assert.strictEqual(socket.status, 'initial');
		});

		test('connection success updates state correctly', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			assert.ok(socket.open);
			assert.strictEqual(socket.status, 'success');
			assert.ok(socket.connected);
		});

		test('update_url reconnects with new URL if already connected', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			assert.strictEqual(socket.url, TEST_URLS.BASE);

			socket.update_url(TEST_URLS.ALTERNATE);

			assert.strictEqual(socket.url, TEST_URLS.ALTERNATE);
			assert.strictEqual(mocks.instances.length, 2);
			assert.strictEqual(mocks.instances[1]?.url, TEST_URLS.ALTERNATE);
			assert.strictEqual(
				mocks.instances[0]?.close_code,
				DEFAULT_CLOSE_CODE,
				'the old socket closed'
			);
		});
	});

	describe('Message handling', () => {
		test('send queues message when socket is not connected', () => {
			const socket = new Socket({ app });

			const sent = socket.send(TEST_MESSAGE.BASIC);
			assert.ok(!sent);
			assert.strictEqual(socket.queued_message_count, 1);
		});

		test('send transmits message when socket is connected', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			const sent = socket.send(TEST_MESSAGE.BASIC);

			assert.ok(sent);
			assert.strictEqual(mocks.last().sent.length, 1);
			const first_message = mocks.last().sent[0];
			assert.isDefined(first_message);
			assert.deepEqual(JSON.parse(first_message), TEST_MESSAGE.BASIC);
		});

		test('retry_queued_messages sends queued messages when connected', () => {
			const socket = new Socket({ app });

			// Queue messages while disconnected (no url_input, so no auto-connect)
			socket.send({ method: 'message_a' });
			socket.send({ method: 'message_b' });
			assert.strictEqual(socket.queued_message_count, 2);

			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			socket.retry_queued_messages();

			assert.strictEqual(mocks.last().sent.length, 2);
			assert.strictEqual(socket.queued_message_count, 0);
		});
	});

	describe('Error handling', () => {
		test('retry_queued_messages moves message to failed when send fails', () => {
			// `FrontendWebsocketClient.send()` catches thrown errors and returns
			// `false`, so the wrapper surfaces a generic reason rather than the
			// underlying `Error.message`.
			const socket = new Socket({ app });

			socket.send(TEST_MESSAGE.BASIC);
			assert.strictEqual(socket.queued_message_count, 1);

			socket.connect(TEST_URLS.BASE);
			mocks.last().send = () => {
				throw new Error('Send operation failed');
			};
			mocks.last().fire_open();
			socket.retry_queued_messages();

			assert.strictEqual(socket.queued_message_count, 0);
			assert.strictEqual(socket.failed_message_count, 1);

			const failed_message = Array.from(socket.failed_messages.values())[0];
			assert.isDefined(failed_message);
			assert.ok(failed_message.reason.length > 0);
		});
	});

	describe('Automatic reconnection', () => {
		test('auto reconnect attempts to reconnect after close', () => {
			const socket = new Socket({ app });
			socket.reconnect_delay = 1000;
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			// Simulate unexpected close; the wrapper maps fuz_app's 'reconnecting'
			// to zzz's 'failure' AsyncStatus for UI compatibility.
			mocks.last().fire_close(1006);

			assert.ok(!socket.open);
			assert.strictEqual(socket.status, 'failure');
			assert.ok(socket.is_reconnect_pending);

			vi.advanceTimersByTime(1000);
			assert.strictEqual(mocks.instances.length, 2);
		});
	});

	describe('Heartbeat', () => {
		/** Advance `total` ms in half-interval steps, answering each heartbeat as it goes out. */
		const idle_answering_heartbeats = async (total: number, step: number): Promise<void> => {
			let answered = 0;
			for (let elapsed = 0; elapsed < total; elapsed += step) {
				await vi.advanceTimersByTimeAsync(step);
				const frames = mocks.last().sent.map((m) => JSON.parse(m));
				for (const frame of frames.slice(answered)) {
					if (frame.method === 'heartbeat') {
						mocks.last().fire_message(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: {} }));
					}
				}
				answered = frames.length;
			}
		};

		test('defaults to fuz_app interval', () => {
			const socket = new Socket({ app });
			assert.strictEqual(socket.heartbeat_interval, DEFAULT_HEARTBEAT_INTERVAL);
		});

		test('an idle socket stays open while heartbeats are answered', async () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			await idle_answering_heartbeats(10 * 60_000, DEFAULT_HEARTBEAT_INTERVAL / 2);

			assert.isNull(mocks.last().close_code);
			assert.ok(socket.connected);
			assert.ok(mocks.last().sent.length > 0, 'heartbeats were sent');
		});

		test('a long interval scales the receive timeout instead of closing idle sockets', async () => {
			const socket = new Socket({ app });
			socket.heartbeat_interval = HEARTBEAT_INTERVAL_BOUNDS.max;
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			await idle_answering_heartbeats(
				4 * HEARTBEAT_INTERVAL_BOUNDS.max,
				HEARTBEAT_INTERVAL_BOUNDS.max / 2
			);

			assert.isNull(mocks.last().close_code);
			assert.ok(socket.connected);
		});

		test('an unanswered heartbeat still closes a dead socket', () => {
			const socket = new Socket({ app });
			socket.auto_reconnect = false;
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			vi.advanceTimersByTime(3 * DEFAULT_HEARTBEAT_INTERVAL);

			assert.strictEqual(mocks.last().close_code, WS_CLOSE_CLIENT_HEARTBEAT_TIMEOUT);
		});
	});

	describe('Settings coercion', () => {
		test('numeric strings are coerced', () => {
			const socket = new Socket({ app });
			socket.heartbeat_interval = '45000' as unknown as number;
			socket.reconnect_delay = '2500' as unknown as number;
			socket.reconnect_delay_max = '20000' as unknown as number;
			assert.strictEqual(socket.heartbeat_interval, 45_000);
			assert.strictEqual(socket.reconnect_delay, 2500);
			assert.strictEqual(socket.reconnect_delay_max, 20_000);
		});

		test('empty, blank, null, and NaN writes keep the current value', () => {
			const socket = new Socket({ app });
			socket.heartbeat_interval = 45_000;
			socket.reconnect_delay = 2500;
			for (const bad of ['', ' ', '\t', null, undefined, NaN, 'abc', Infinity, []]) {
				socket.heartbeat_interval = bad as unknown as number;
				socket.reconnect_delay = bad as unknown as number;
				socket.reconnect_delay_max = bad as unknown as number;
			}
			assert.strictEqual(socket.heartbeat_interval, 45_000);
			assert.strictEqual(socket.reconnect_delay, 2500);
		});

		test('out-of-range writes are clamped', () => {
			const socket = new Socket({ app });
			socket.heartbeat_interval = 0;
			socket.reconnect_delay = 0;
			socket.reconnect_delay_max = -5;
			assert.strictEqual(socket.heartbeat_interval, HEARTBEAT_INTERVAL_BOUNDS.min);
			assert.strictEqual(socket.reconnect_delay, RECONNECT_DELAY_BOUNDS.min);
			assert.strictEqual(socket.reconnect_delay_max, RECONNECT_DELAY_BOUNDS.min);
			socket.heartbeat_interval = 1e12;
			socket.reconnect_delay = 1e12;
			assert.strictEqual(socket.heartbeat_interval, HEARTBEAT_INTERVAL_BOUNDS.max);
			assert.strictEqual(socket.reconnect_delay, RECONNECT_DELAY_BOUNDS.max);
		});

		test('a zero reconnect delay cannot spin a reconnect loop', () => {
			const socket = new Socket({ app });
			socket.reconnect_delay = '' as unknown as number;
			socket.reconnect_delay = 0;
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			mocks.last().fire_close(1006);

			vi.advanceTimersByTime(RECONNECT_DELAY_BOUNDS.min - 1);
			assert.strictEqual(mocks.instances.length, 1);
			vi.advanceTimersByTime(1);
			assert.strictEqual(mocks.instances.length, 2);
		});
	});

	describe('Traffic timestamps', () => {
		test('an RPC request stamps last send, and its response last receive', async () => {
			vi.setSystemTime(1_000);
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			assert.isNull(socket.last_send_time);

			const pending = socket.request('project_find', {}, { id: 'req-1' });
			assert.strictEqual(socket.last_send_time, 1_000);
			assert.isNull(socket.last_receive_time);

			vi.setSystemTime(2_000);
			mocks
				.last()
				.fire_message(JSON.stringify({ jsonrpc: '2.0', id: 'req-1', result: { projects: [] } }));
			await pending;
			assert.strictEqual(socket.last_receive_time, 2_000);
		});

		test('a heartbeat stamps last send, and a notification last receive', () => {
			vi.setSystemTime(1_000);
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();

			vi.setSystemTime(1_000 + DEFAULT_HEARTBEAT_INTERVAL);
			vi.advanceTimersByTime(DEFAULT_HEARTBEAT_INTERVAL);
			assert.ok(
				mocks.last().sent.some((m) => JSON.parse(m).method === 'heartbeat'),
				'a heartbeat went out'
			);
			assert.isNotNull(socket.last_send_time);
			assert.isAtLeast(socket.last_send_time, 1_000 + DEFAULT_HEARTBEAT_INTERVAL);

			vi.setSystemTime(500_000);
			mocks
				.last()
				.fire_message(JSON.stringify({ jsonrpc: '2.0', method: 'filer_change', params: {} }));
			assert.strictEqual(socket.last_receive_time, 500_000);
		});

		test('an error response stamps last receive', async () => {
			vi.setSystemTime(1_000);
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			const pending = socket.request('project_find', {}, { id: 'req-err' });

			vi.setSystemTime(3_000);
			mocks.last().fire_message(
				JSON.stringify({
					jsonrpc: '2.0',
					id: 'req-err',
					error: { code: -32603, message: 'boom' }
				})
			);
			await pending.catch(() => {});
			assert.strictEqual(socket.last_receive_time, 3_000);
		});

		test('a request queued while disconnected does not stamp last send', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			void socket.request('project_find', {}, { id: 'req-2' }).catch(() => {});
			assert.isNull(socket.last_send_time);
		});
	});

	describe('Connection duration', () => {
		/** Connects at `connected_at`, then reads the duration with `Time` at `now_ms`. */
		const duration_rounded_at = (connected_at: number, now_ms: number): number | null => {
			vi.setSystemTime(connected_at);
			(app as any).time = { now_ms, interval: 60_000 };
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			assert.strictEqual(socket.last_connect_time, connected_at);
			return socket.connection_duration_rounded;
		};

		test('under one interval rounds down to 0, not up to a minute', () => {
			assert.strictEqual(duration_rounded_at(1_000, 1_000 + 59_999), 0);
		});

		test('rounds down, never overstating the time connected', () => {
			assert.strictEqual(duration_rounded_at(1_000, 1_000 + 119_999), 60_000);
			assert.strictEqual(duration_rounded_at(1_000, 1_000 + 120_000), 120_000);
		});

		test('is null while disconnected', () => {
			(app as any).time = { now_ms: 10_000, interval: 60_000 };
			const socket = new Socket({ app });
			assert.isNull(socket.connection_duration_rounded);
		});
	});

	describe('Revocation', () => {
		test('revoked reflects a session-revoked close', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			assert.ok(!socket.revoked);

			mocks.last().fire_close(WS_CLOSE_SESSION_REVOKED);

			assert.ok(socket.revoked);
			assert.strictEqual(socket.status, 'failure');
		});

		test('reconnect_revoked replaces a revoked client with a fresh connection', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			const constructed = () => mocks.instances.length;
			assert.strictEqual(constructed(), 1);

			// not revoked — nothing to do
			assert.ok(!socket.reconnect_revoked());
			assert.strictEqual(constructed(), 1);

			mocks.last().fire_close(WS_CLOSE_SESSION_REVOKED);
			assert.ok(socket.revoked);
			// a revoked client never reconnects on its own
			vi.advanceTimersByTime(60_000);
			assert.strictEqual(constructed(), 1);

			assert.ok(socket.reconnect_revoked());
			assert.strictEqual(constructed(), 2, 'a new WebSocket to the same URL');
			assert.strictEqual(mocks.last().url, TEST_URLS.BASE);
			assert.ok(!socket.revoked);
			mocks.last().fire_open();
			assert.ok(socket.connected);
		});

		/** Opens the newest WebSocket and has the server revoke it, then asks for a reopen. */
		const revoke_and_reopen = (socket: Socket): void => {
			mocks.last().fire_open();
			mocks.last().fire_close(WS_CLOSE_SESSION_REVOKED);
			assert.ok(socket.reconnect_revoked());
		};

		test('reconnect_revoked waits, longer each time, when the last reopen was just revoked too', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			const constructed = () => mocks.instances.length;

			revoke_and_reopen(socket);
			assert.strictEqual(constructed(), 2, 'the first reopen is immediate');

			let expected = 2;
			for (const delay of [1_000, 1_500, 2_250]) {
				revoke_and_reopen(socket);
				assert.strictEqual(constructed(), expected, `not before ${delay}ms`);
				vi.advanceTimersByTime(delay - 1);
				// asking again while one waits neither restarts nor skips the wait
				assert.ok(socket.reconnect_revoked());
				assert.strictEqual(constructed(), expected, `not before ${delay}ms`);
				vi.advanceTimersByTime(1);
				assert.strictEqual(constructed(), ++expected, `after ${delay}ms`);
			}
		});

		test('the wait is capped at reconnect_delay_max', () => {
			const socket = new Socket({ app });
			socket.reconnect_delay_max = 1_200;
			socket.connect(TEST_URLS.BASE);
			revoke_and_reopen(socket);
			revoke_and_reopen(socket);
			vi.advanceTimersByTime(1_000);
			revoke_and_reopen(socket);
			vi.advanceTimersByTime(1_199);
			assert.strictEqual(mocks.instances.length, 3);
			vi.advanceTimersByTime(1);
			assert.strictEqual(mocks.instances.length, 4);
		});

		test('a revocation long after a reopen is answered at once', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			revoke_and_reopen(socket);
			revoke_and_reopen(socket);
			vi.advanceTimersByTime(1_000);
			assert.strictEqual(mocks.instances.length, 3);
			mocks.last().fire_open();
			// kept alive by the server's frames, past the heartbeat's receive timeout
			for (let i = 0; i < 3; i++) {
				vi.advanceTimersByTime(10_000);
				mocks.last().fire_message('{}');
			}
			mocks.last().fire_close(WS_CLOSE_SESSION_REVOKED);
			assert.ok(socket.reconnect_revoked());
			assert.strictEqual(mocks.instances.length, 4);
		});

		test('a disconnect or a connect while a reopen waits replaces it', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			revoke_and_reopen(socket);
			revoke_and_reopen(socket);
			socket.disconnect();
			vi.advanceTimersByTime(60_000);
			assert.strictEqual(mocks.instances.length, 2, 'disconnected, so nothing reopens');

			socket.connect();
			revoke_and_reopen(socket);
			revoke_and_reopen(socket);
			const constructed = mocks.instances.length;
			socket.connect();
			mocks.last().fire_open();
			vi.advanceTimersByTime(10_000);
			assert.strictEqual(mocks.instances.length, constructed + 1);
			assert.ok(socket.connected);
		});

		test('a wait that ends with no URL to open leaves the next reopen free', () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			revoke_and_reopen(socket);
			revoke_and_reopen(socket);
			socket.url_input = '';
			vi.advanceTimersByTime(1_000);
			assert.strictEqual(mocks.instances.length, 2, 'nothing to open');
			assert.ok(socket.revoked);

			socket.url_input = TEST_URLS.BASE;
			vi.advanceTimersByTime(30_000);
			assert.ok(socket.reconnect_revoked());
			assert.strictEqual(mocks.instances.length, 3);
			error.mockRestore();
		});
	});

	describe('Connection limit', () => {
		const constructed = (): number => mocks.instances.length;

		test('superseded reflects a connection-limit close', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			assert.ok(!socket.superseded);

			mocks.last().fire_close(WS_CLOSE_CONNECTION_LIMIT);

			assert.ok(socket.superseded);
			assert.ok(!socket.revoked);
			assert.ok(!socket.connected);
			assert.ok(!socket.is_reconnect_pending);
			// reads like a socket that was never connected — hence the `superseded` check
			assert.strictEqual(socket.status, 'initial');
		});

		test('a superseded socket does not auto-reconnect', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			assert.ok(socket.auto_reconnect);
			assert.strictEqual(constructed(), 1);

			mocks.last().fire_close(WS_CLOSE_CONNECTION_LIMIT);
			assert.ok(socket.superseded);

			// no reconnect is scheduled
			vi.advanceTimersByTime(60_000);
			assert.strictEqual(constructed(), 1);

			// and a fire-and-forget send queues without reopening the socket
			assert.ok(!socket.send(TEST_MESSAGE.BASIC));
			assert.strictEqual(socket.queued_message_count, 1);
			assert.strictEqual(constructed(), 1);
			assert.ok(socket.superseded);
		});

		test('a send still connects a disconnected socket that was not superseded', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			socket.disconnect();
			assert.strictEqual(socket.status, 'initial');
			assert.ok(!socket.superseded);
			assert.strictEqual(constructed(), 1);

			assert.ok(!socket.send(TEST_MESSAGE.BASIC));
			assert.strictEqual(constructed(), 2);
		});

		test('connect reopens a superseded socket', () => {
			const socket = new Socket({ app });
			socket.connect(TEST_URLS.BASE);
			mocks.last().fire_open();
			mocks.last().fire_close(WS_CLOSE_CONNECTION_LIMIT);
			assert.ok(socket.superseded);

			socket.connect();

			assert.strictEqual(constructed(), 2, 'a new WebSocket to the same URL');
			assert.strictEqual(mocks.last().url, TEST_URLS.BASE);
			assert.ok(!socket.superseded);
			mocks.last().fire_open();
			assert.ok(socket.connected);
		});
	});
});
