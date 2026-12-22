/**
 * Stands in for the daemon behind `app.api`.
 *
 * @module
 */

import type { JsonrpcErrorCode, JsonrpcErrorObject } from '@fuzdev/fuz_app/http/jsonrpc.ts';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';
import { create_stub_api } from '@fuzdev/fuz_app/testing/stub_api.ts';
import { assert, onTestFinished } from 'vitest';

import type { Frontend } from '#lib/frontend.svelte.ts';
import type { FrontendRpcApi } from '#lib/intent_spec.ts';

/** What `app.api[TMethod]` resolves to. */
export type ApiResult<TMethod extends keyof FrontendRpcApi> = Awaited<
	ReturnType<FrontendRpcApi[TMethod]>
>;

/**
 * Replaces `app.api` with one that answers only `methods`. Calling any other throws naming it and
 * fails the test, whatever the app does with the throw.
 * A test adds or replaces one later by assigning it, as `app.api.diskfile_read = …`.
 */
export const stub_app_api = (app: Frontend, methods: Partial<FrontendRpcApi>): void => {
	const unexpected: Array<string> = [];
	(app as { api: FrontendRpcApi }).api = new Proxy(create_stub_api<FrontendRpcApi>(methods), {
		get: (stub, key, receiver) => {
			const value = Reflect.get(stub, key, receiver);
			if (key in stub || typeof value !== 'function') return value;
			return () => {
				unexpected.push(String(key));
				return value();
			};
		}
	});
	onTestFinished(() => {
		assert.deepEqual(unexpected, [], 'calls the test did not stub');
	});
};

export const result_ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

export const result_error = (
	code: JsonrpcErrorCode,
	message: string,
	data?: { reason: string }
): { ok: false; error: JsonrpcErrorObject } => ({
	ok: false,
	error: data ? { code, message, data } : { code, message }
});

/**
 * The saved-workspace methods of a fake `app.api`: nothing saved, every save
 * taken — spread into a test's fake api, so a session load's
 * `Workspaces.start_persistence` resumes without a daemon.
 */
export const FAKE_WORKSPACE_API: Pick<FrontendRpcApi, 'workspace_load' | 'workspace_save'> = {
	workspace_load: () => Promise.resolve(result_ok({ workspace: null })),
	workspace_save: () => Promise.resolve(result_ok(null))
};

/** A `completion_create` in flight. */
export interface PendingCompletion {
	completion_request: Parameters<FrontendRpcApi['completion_create']>[0]['completion_request'];
	signal: AbortSignal | undefined;
	/** Settles the call; the turn is the test's to settle, as `completion_progress` would. */
	resolve: () => void;
}

/**
 * Replaces `app.api` with a `completion_create` that stays in flight until the
 * test resolves it or the caller aborts, as the WebSocket client does.
 *
 * @returns the calls, in order
 */
export const stub_pending_completions = (app: Frontend): Array<PendingCompletion> => {
	const calls: Array<PendingCompletion> = [];
	stub_app_api(app, {
		completion_create: (input, options) =>
			new Promise((resolve) => {
				const settle = (): void =>
					resolve(result_error(JSONRPC_ERROR_CODES.internal_error, 'settled by the test'));
				calls.push({
					completion_request: input.completion_request,
					signal: options?.signal,
					resolve: settle
				});
				options?.signal?.addEventListener('abort', settle);
			})
	});
	return calls;
};
