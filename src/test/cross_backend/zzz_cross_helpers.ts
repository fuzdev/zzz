/**
 * Shared steps for the zzz cross-backend suites against a spawned
 * `testing_zzzd`: the per-test setup, calling a method as the keeper, and
 * opening the keeper's socket. Not a test file itself: the cross-backend
 * project runs only `*.cross.test.ts`.
 *
 * @module
 */

import { inject_backend_handle } from '@fuzdev/fuz_app/testing/cross_backend/provided_context.ts';
import { default_cross_process_setup } from '@fuzdev/fuz_app/testing/cross_backend/setup.ts';
import { open_session_ws } from '@fuzdev/fuz_app/testing/cross_backend/ws_endpoint.ts';
import { rpc_call } from '@fuzdev/fuz_app/testing/rpc_helpers.ts';
import type { WsTransportClient } from '@fuzdev/fuz_app/testing/transports/ws_transport.ts';

/** The spawned backend the project's global setup provides. */
export const handle = inject_backend_handle();

/** Fire `_testing_reset` for a fresh keeper. */
export const setup_test = default_cross_process_setup(handle);

/** A test's fixture: the keeper, and how to make other accounts. */
export type CrossFixture = Awaited<ReturnType<typeof setup_test>>;

/** Call `method` over HTTP as the keeper. */
export const call = (
	fixture: CrossFixture,
	method: string,
	params?: Record<string, unknown>
): ReturnType<typeof rpc_call> =>
	rpc_call({
		app: fixture.transport,
		path: handle.config.rpc_path,
		method,
		params,
		headers: fixture.create_session_headers()
	});

/** Open the account's session socket, admitted, so pushes reach it. */
export const open_ws = (
	account: Pick<CrossFixture, 'create_session_headers'>
): Promise<WsTransportClient> => open_session_ws(handle.config, account, { admitted: true });
