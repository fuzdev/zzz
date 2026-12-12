// @vitest-environment jsdom

import { describe, test, assert, vi, afterEach } from 'vitest';
import { expect_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';

import { Frontend } from '#lib/frontend.svelte.ts';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('Frontend on_unauthenticated', () => {
	const stub_rpc_error = (status: number, code: number): void => {
		vi.stubGlobal('fetch', async (_url: string, init: { body?: string }) => {
			const id = init.body ? JSON.parse(init.body).id : null;
			return new Response(
				JSON.stringify({ jsonrpc: '2.0', id, error: { code, message: 'no session' } }),
				{ status }
			);
		});
	};

	test('fires when an action fails with unauthenticated', async () => {
		expect_logged_error('[frontend_action_handlers] update file failed: /a/b.txt');
		stub_rpc_error(401, JSONRPC_ERROR_CODES.unauthenticated);
		let calls = 0;
		const app = new Frontend({
			http_rpc_url: 'http://x/api/rpc',
			on_unauthenticated: () => calls++
		});
		const result = await app.api.diskfile_update({ path: '/a/b.txt', content: 'x' });
		assert.ok(!result.ok);
		assert.strictEqual(result.error.code, JSONRPC_ERROR_CODES.unauthenticated);
		assert.strictEqual(calls, 1);
	});

	test('does not fire for other errors', async () => {
		expect_logged_error('[frontend_action_handlers] update file failed: /a/b.txt');
		stub_rpc_error(403, JSONRPC_ERROR_CODES.forbidden);
		let calls = 0;
		const app = new Frontend({
			http_rpc_url: 'http://x/api/rpc',
			on_unauthenticated: () => calls++
		});
		const result = await app.api.diskfile_update({ path: '/a/b.txt', content: 'x' });
		assert.ok(!result.ok);
		assert.strictEqual(calls, 0);
	});
});

describe('Frontend dispose', () => {
	test('closes the socket so no reconnect loop is left behind', () => {
		const app = new Frontend();
		const disconnect = vi.spyOn(app.socket, 'disconnect');
		app.dispose();
		assert.strictEqual(disconnect.mock.calls.length, 1);
	});
});
