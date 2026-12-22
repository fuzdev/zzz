import type { Frontend } from '#lib/frontend.svelte.ts';

import { stub_app_api, type ApiResult } from './api_test_helpers.ts';

type TerminalMethod =
	'terminal_create' | 'terminal_data_send' | 'terminal_resize' | 'terminal_ack' | 'terminal_close';

/** A stubbed terminal RPC call, settled manually by the test. */
export interface StubbedTerminalCall {
	method: TerminalMethod;
	input: any;
	resolve: (result: ApiResult<TerminalMethod>) => void;
}

/**
 * Replaces `app.api` with stubs for the terminal methods that stay in flight
 * until the test resolves them with `result_ok` / `result_error`.
 *
 * @returns the calls, in order
 */
export const stub_terminal_api = (app: Frontend): Array<StubbedTerminalCall> => {
	const calls: Array<StubbedTerminalCall> = [];
	const pending =
		<TMethod extends TerminalMethod>(method: TMethod) =>
		(input: unknown): Promise<ApiResult<TMethod>> =>
			new Promise((resolve) => {
				calls.push({ method, input, resolve: resolve as StubbedTerminalCall['resolve'] });
			});
	stub_app_api(app, {
		terminal_create: pending('terminal_create'),
		terminal_data_send: pending('terminal_data_send'),
		terminal_resize: pending('terminal_resize'),
		terminal_ack: pending('terminal_ack'),
		terminal_close: pending('terminal_close')
	});
	return calls;
};

export const calls_of = (
	calls: Array<StubbedTerminalCall>,
	method: TerminalMethod
): Array<StubbedTerminalCall> => calls.filter((c) => c.method === method);
