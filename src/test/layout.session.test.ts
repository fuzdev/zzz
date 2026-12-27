// @vitest-environment jsdom

/**
 * The root layout's session wiring: what a socket the daemon closed as revoked
 * leads to, for each answer of the session recheck.
 */

import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { WS_CLOSE_SESSION_REVOKED } from '@fuzdev/fuz_app/actions/transports.ts';
import {
	ACCOUNT_STATUS_PATH,
	SESSION_RECHECK_TIMEOUT_MS
} from '@fuzdev/fuz_app/ui/auth_state.svelte.ts';
import { HEALTH_PATH } from '@fuzdev/fuz_app/http/health_schema.ts';
import { allow_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import {
	install_mock_websocket,
	type MockWebSocketInstall
} from '@fuzdev/fuz_app/testing/mock_websocket.ts';

import Layout from '#routes/+layout.svelte';

import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';

vi.mock('$app/navigation', () => ({
	afterNavigate: vi.fn(),
	beforeNavigate: vi.fn(),
	goto: vi.fn(),
	onNavigate: vi.fn()
}));

const ACCOUNT_ID = create_uuid();

const json = (status: number, body: unknown): Response =>
	new Response(JSON.stringify(body), { status });

const live_session = (): Response =>
	json(200, { account: { id: ACCOUNT_ID, username: 'me' }, actor: null, role_grants: [] });

let mocks: MockWebSocketInstall;
let answer_status: (signal?: AbortSignal | null) => Response | Promise<Response>;
let status_reads: number;
let cleanup: (() => void) | undefined;

const mount_signed_in = async (): Promise<void> => {
	const target = document.createElement('div');
	document.body.append(target);
	const children = createRawSnippet(() => ({ render: () => '<p>page</p>' }));
	const mounted = mount(Layout, { target, props: { children } });
	cleanup = () => {
		void unmount(mounted);
		target.remove();
	};
	await vi.waitFor(() => assert.strictEqual(mocks.instances.length, 1));
	mocks.last().fire_open();
	flushSync();
	status_reads = 0;
};

const revoke = (): void => {
	mocks.last().fire_close(WS_CLOSE_SESSION_REVOKED);
	flushSync();
};

beforeEach(() => {
	mocks = install_mock_websocket();
	answer_status = live_session;
	status_reads = 0;
	allow_logged_error('session load failed', 'the revocation rejects the boot load in flight');
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	vi.stubGlobal('matchMedia', () => ({
		matches: false,
		addEventListener: () => {},
		removeEventListener: () => {}
	}));
	vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url.endsWith(HEALTH_PATH)) return json(200, { status: 'ok' });
		if (url.endsWith(ACCOUNT_STATUS_PATH)) {
			status_reads++;
			return answer_status(init?.signal);
		}
		// the calls that fall back to HTTP while the socket is closed
		return new Promise<Response>(() => {});
	});
});
afterEach(() => {
	cleanup?.();
	cleanup = undefined;
	mocks.restore();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('a socket closed as revoked', () => {
	test('reopens when the session is still live', async () => {
		await mount_signed_in();
		revoke();
		await vi.waitFor(() => assert.strictEqual(mocks.instances.length, 2));
		assert.strictEqual(status_reads, 1);
	});

	for (const [name, answer] of [
		['a 5xx', () => json(503, {})],
		['a network error', () => Promise.reject(new TypeError('failed to fetch'))]
	] as const) {
		test(`reopens when the recheck can't tell: ${name}`, async () => {
			await mount_signed_in();
			answer_status = answer;
			revoke();
			await vi.waitFor(() => assert.strictEqual(mocks.instances.length, 2));
			assert.strictEqual(status_reads, 1);
		});
	}

	test("reopens when the recheck can't tell: a timeout", async () => {
		await mount_signed_in();
		answer_status = (signal) =>
			new Promise((_, reject) => {
				assert.ok(signal);
				signal.addEventListener('abort', () => reject(signal.reason as Error));
			});
		vi.useFakeTimers();
		revoke();
		await vi.advanceTimersByTimeAsync(SESSION_RECHECK_TIMEOUT_MS - 1);
		assert.strictEqual(mocks.instances.length, 1);
		await vi.advanceTimersByTimeAsync(1);
		assert.strictEqual(mocks.instances.length, 2);
	});

	test('stays closed when the session ended', async () => {
		await mount_signed_in();
		answer_status = () => json(401, { bootstrap_available: false });
		revoke();
		await vi.waitFor(() => assert.ok(document.body.textContent.includes('No account yet?')));
		assert.strictEqual(mocks.instances.length, 1);
	});
});
