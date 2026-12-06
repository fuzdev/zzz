/**
 * Cross-backend tests for the saved workspaces (`workspace_load` /
 * `workspace_save`, the `zzz_workspace` table): a save resumes on load as
 * saved, the last save wins, the window with no project has one of its own,
 * each account sees only its own, and the refusals — a relative root, a
 * version out of range, a snapshot that isn't an object, holds a NUL, or is
 * over `WORKSPACE_DATA_MAX_BYTES`.
 *
 * @module
 */

import { describe, test, assert } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { inject_backend_handle } from '@fuzdev/fuz_app/testing/cross_backend/provided_context.ts';
import {
	default_cross_process_setup,
	type TestFixture
} from '@fuzdev/fuz_app/testing/cross_backend/setup.ts';
import { rpc_call } from '@fuzdev/fuz_app/testing/rpc_helpers.ts';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';
import { ERROR_PARAMS_NUL } from '@fuzdev/fuz_app/http/error_schemas.ts';

import {
	ERROR_WORKSPACE_TOO_LARGE,
	WORKSPACE_DATA_MAX_BYTES,
	workspace_load_action_spec,
	workspace_save_action_spec
} from '#lib/action_specs.ts';

const handle = inject_backend_handle();
const setup_test = default_cross_process_setup(handle);

const call = (
	fixture: TestFixture,
	method: string,
	params: unknown,
	headers?: Record<string, string>
): ReturnType<typeof rpc_call> =>
	rpc_call({
		app: headers ? fixture.fresh_transport() : fixture.transport,
		path: handle.config.rpc_path,
		method,
		params,
		...(headers ? { headers } : {})
	});

const load = async (
	fixture: TestFixture,
	root: string | null,
	headers?: Record<string, string>
): Promise<unknown> => {
	const res = await call(fixture, workspace_load_action_spec.method, { root }, headers);
	assert.ok(res.ok, JSON.stringify(res));
	return parse_or_throw(workspace_load_action_spec.output, res.result).workspace;
};

const save = async (
	fixture: TestFixture,
	params: unknown,
	headers?: Record<string, string>
): ReturnType<typeof rpc_call> => call(fixture, workspace_save_action_spec.method, params, headers);

describe('saved workspaces', () => {
	test('a save resumes on load as saved, the last save winning', async () => {
		const fixture = await setup_test();
		const root = '/home/me/dev/';
		assert.isNull(await load(fixture, root), 'none saved yet');

		// nested nulls pass the strict decode's top-level null walk
		const data = {
			panes: { sidebar: { show: true, size: 300 } },
			groups: [],
			note: 'ünïcode',
			nested: { a: null, list: [null, 1] }
		};
		const first = await save(fixture, { root, version: 1, data });
		assert.ok(first.ok, JSON.stringify(first));
		parse_or_throw(workspace_save_action_spec.output, first.result);
		assert.deepEqual(await load(fixture, root), { version: 1, data });

		assert.ok((await save(fixture, { root, version: 2, data: { b: 2 } })).ok);
		assert.deepEqual(await load(fixture, root), { version: 2, data: { b: 2 } });

		assert.ok((await save(fixture, { root, version: 2_147_483_647, data: {} })).ok, 'i32 max');
		assert.ok((await save(fixture, { root, version: 2, data: { b: 2 } })).ok);

		// the twin adds a missing trailing slash: the same key
		assert.deepEqual(await load(fixture, '/home/me/dev'), { version: 2, data: { b: 2 } });
		assert.isNull(await load(fixture, '/home/me/other/'), 'another root is its own');
	});

	test('the window with no project has one of its own', async () => {
		const fixture = await setup_test();
		assert.isNull(await load(fixture, null));
		assert.ok((await save(fixture, { root: null, version: 1, data: { a: 1 } })).ok);
		assert.ok((await save(fixture, { root: null, version: 1, data: { a: 2 } })).ok);
		assert.deepEqual(await load(fixture, null), { version: 1, data: { a: 2 } });
		assert.isNull(await load(fixture, '/a/'));
	});

	test("each account sees only its own, another's root its own row", async () => {
		const fixture = await setup_test();
		const root = '/shared/';
		assert.ok((await save(fixture, { root, version: 1, data: { mine: true } })).ok);
		const other = await fixture.create_account({ username: 'workspace_stranger' });
		const headers = other.create_session_headers();
		assert.isNull(await load(fixture, root, headers));
		assert.ok((await save(fixture, { root, version: 1, data: { theirs: true } }, headers)).ok);
		assert.deepEqual(await load(fixture, root), { version: 1, data: { mine: true } });
		assert.deepEqual(await load(fixture, root, headers), { version: 1, data: { theirs: true } });
	});

	test('refuses a malformed input', async () => {
		const fixture = await setup_test();
		const refused = async (method: string, params: unknown, why: string): Promise<void> => {
			const res = await call(fixture, method, params);
			assert.ok(!res.ok, why);
			assert.strictEqual(res.error.code, JSONRPC_ERROR_CODES.invalid_params, why);
		};
		const ok = { root: '/a/', version: 1, data: {} };
		for (const [params, why] of [
			[{ ...ok, root: 'a/' }, 'a relative root'],
			[{ ...ok, root: undefined }, 'no root'],
			[{ ...ok, version: 0 }, 'version 0'],
			[{ ...ok, version: 1.5 }, 'a fractional version'],
			[{ ...ok, version: 2_147_483_648 }, 'a version past i32'],
			[{ ...ok, data: [] }, 'an array'],
			[{ ...ok, data: null }, 'null data'],
			[{ ...ok, extra: 1 }, 'an unknown key']
		] as const) {
			await refused(workspace_save_action_spec.method, params, why);
		}
		await refused(workspace_load_action_spec.method, { root: 'a/' }, 'a relative root');
		await refused(workspace_load_action_spec.method, {}, 'no root');
		assert.isNull(await load(fixture, '/a/'), 'nothing saved');
	});

	test('refuses a snapshot holding a NUL, which jsonb cannot store', async () => {
		const fixture = await setup_test();
		for (const data of [{ s: 'a\u0000b' }, { nested: [{ 'k\u0000': 1 }] }]) {
			const res = await save(fixture, { root: '/a/', version: 1, data });
			assert.ok(!res.ok, JSON.stringify(data));
			assert.strictEqual(res.error.code, JSONRPC_ERROR_CODES.invalid_params);
			// the dispatcher's, before the handler: never a failed write
			assert.deepEqual(res.error.data, { reason: ERROR_PARAMS_NUL });
		}
		assert.isNull(await load(fixture, '/a/'));
	});

	test(`refuses a snapshot over ${WORKSPACE_DATA_MAX_BYTES} bytes, and takes one at it`, async () => {
		const fixture = await setup_test();
		// `{"s":"…"}` is 8 bytes around the string
		const at = { s: 'x'.repeat(WORKSPACE_DATA_MAX_BYTES - 8) };
		assert.strictEqual(JSON.stringify(at).length, WORKSPACE_DATA_MAX_BYTES);
		assert.ok((await save(fixture, { root: '/a/', version: 1, data: at })).ok, 'at the cap');
		const over = { s: 'x'.repeat(WORKSPACE_DATA_MAX_BYTES - 7) };
		const res = await save(fixture, { root: '/a/', version: 2, data: over });
		assert.ok(!res.ok);
		assert.strictEqual(res.error.code, JSONRPC_ERROR_CODES.invalid_params);
		assert.deepEqual(res.error.data, { reason: ERROR_WORKSPACE_TOO_LARGE });
		assert.strictEqual(
			((await load(fixture, '/a/')) as { version: number }).version,
			1,
			'the one at the cap kept'
		);
	});
});
