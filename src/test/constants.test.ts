import { afterEach, beforeEach, describe, test, vi, assert } from 'vitest';

const ORIGIN = 'http://localhost:4460';

/** Loads `constants.ts` as a page at `ORIGIN` does, with `PUBLIC_ZZZ_SERVER_PORT` set to `port`. */
const load_with_port = async (port: string): Promise<typeof import('#lib/constants.ts')> => {
	vi.doMock('$app/env/public', () => ({
		PUBLIC_ZZZ_SERVER_PROTOCOL: '',
		PUBLIC_ZZZ_SERVER_HOST: '',
		PUBLIC_ZZZ_SERVER_PORT: port,
		PUBLIC_ZZZ_SERVER_API_PATH: '',
		PUBLIC_ZZZ_WEBSOCKET_URL: ''
	}));
	return import('#lib/constants.ts');
};

beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('location', new URL(ORIGIN));
});

afterEach(() => {
	vi.doUnmock('$app/env/public');
	vi.unstubAllGlobals();
});

describe('SERVER_URL', () => {
	test('a set port names the server', async () => {
		const { SERVER_URL, API_URL } = await load_with_port('5460');
		assert.strictEqual(SERVER_URL, 'http://localhost:5460');
		assert.strictEqual(API_URL, 'http://localhost:5460/api');
	});

	// `check_dev_server_port` passes a blank port because the UI then calls its own origin
	for (const port of ['', '  ']) {
		test(`a blank port ${JSON.stringify(port)} falls back to the page's origin`, async () => {
			const { SERVER_URL, API_URL } = await load_with_port(port);
			assert.strictEqual(SERVER_URL, ORIGIN);
			assert.strictEqual(API_URL, `${ORIGIN}/api`);
		});
	}
});
