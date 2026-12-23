// @vitest-environment jsdom

import { test, describe, beforeEach, assert } from 'vitest';
import { wait } from '@fuzdev/fuz_util/async.ts';
import { allow_logged_error, expect_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import type { JsonrpcErrorCode } from '@fuzdev/fuz_app/http/jsonrpc.ts';
import { type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { get_datetime_now } from '#lib/datetime.ts';
import { JSONRPC_ERROR_CODES } from '#lib/zzz_jsonrpc_errors.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { CHAT_AUTONAME_ATTEMPTS_MAX, type Chat } from '#lib/chat.svelte.ts';
import { Turn } from '#lib/turn.svelte.ts';
import type { CompletionResponse } from '#lib/completion_types.ts';
import { BOTS_DEFAULT } from '#lib/config_defaults.ts';

import { stub_app_api, result_ok } from './api_test_helpers.ts';

const NAMER = BOTS_DEFAULT.namerbot;

type NamerReply =
	| { ok: true; name: string }
	| { ok: false; code: JsonrpcErrorCode; message: string; data?: unknown };

let app: Frontend;
let namer_replies: Array<NamerReply>;
let namer_calls: number;
/** The provider of each namer request. */
let namer_providers: Array<string>;
/** Resolves the next namer request; set while one is held in flight. */
let hold_namer: Promise<void> | null;
/** Held back until resolved: replies for threads on model `m_slow`. */
let hold_slow: Promise<void> | null;

const create_claude_response = (text: string): CompletionResponse => ({
	created: get_datetime_now(),
	provider_name: 'claude',
	model: 'm',
	data: { type: 'claude', value: { content: [{ type: 'text', text }], stop_reason: 'end_turn' } }
});

beforeEach(() => {
	app = new Frontend({
		models: [
			{ name: 'm', provider_name: 'claude' },
			{ name: 'm_slow', provider_name: 'claude' },
			{ name: 'm_gpt', provider_name: 'chatgpt' },
			{ name: NAMER, provider_name: 'claude' }
		]
	});
	namer_replies = [];
	namer_calls = 0;
	namer_providers = [];
	hold_namer = null;
	hold_slow = null;
	stub_app_api(app, {
		completion_create: async (input) => {
			if (input.completion_request.model === NAMER) {
				namer_calls++;
				namer_providers.push(input.completion_request.provider_name);
				if (hold_namer) await hold_namer;
				const reply = namer_replies.shift() ?? { ok: true, name: 'named' };
				return reply.ok
					? result_ok({ completion_response: create_claude_response(reply.name) })
					: { ok: false, error: { code: reply.code, message: reply.message, data: reply.data } };
			}
			if (input.completion_request.model === 'm_slow' && hold_slow) await hold_slow;
			// the chat's own completion: settle the assistant turn with a reply
			const turn = app.cell_registry.all.get(input._meta!.progressToken as Uuid);
			assert(turn instanceof Turn);
			turn.set_completion_text('reply');
			turn.response = create_claude_response('reply');
			return result_ok({ completion_response: turn.response });
		}
	});
});

const create_chat = (name?: string, model_name = 'm'): Chat => {
	const chat = app.chats.add(name === undefined ? undefined : { name });
	chat.add_thread(app.models.find_by_name(model_name)!);
	return chat;
};

/** Sends to the chat's first thread and lets auto-naming finish. */
const send = async (chat: Chat): Promise<void> => {
	await chat.send_to_thread(chat.thread_ids[0]!, 'hello');
	await wait();
};

const transient = (message = 'claude: Overloaded'): NamerReply => ({
	ok: false,
	code: JSONRPC_ERROR_CODES.ai_provider_error,
	message
});

/** A provider failure for a non-2xx upstream response, as the backend sends it. */
const http_error = (status: number): NamerReply => ({
	ok: false,
	code: JSONRPC_ERROR_CODES.ai_provider_error,
	message: `claude: upstream ${status}`,
	data: { reason: 'provider_http_error', status }
});

describe('Chat auto-naming', () => {
	test('names a new chat once, then leaves the name alone', async () => {
		const chat = create_chat();
		assert.ok(chat.autoname);
		namer_replies.push({ ok: true, name: 'greetings' });
		await send(chat);
		assert.strictEqual(chat.name, 'greetings');
		assert.ok(!chat.autoname);
		assert.strictEqual(chat.init_name_status, 'success');

		await send(chat);
		assert.strictEqual(namer_calls, 1);
		assert.strictEqual(chat.name, 'greetings');
	});

	test('retries a transient failure on later sends, then gives up', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 2)');
		expect_logged_error(
			'[chat.init_name_from_turns] failed to name the chat (attempt 3, giving up)'
		);
		const chat = create_chat();
		for (let i = 0; i < CHAT_AUTONAME_ATTEMPTS_MAX + 2; i++) namer_replies.push(transient());
		for (let i = 0; i < CHAT_AUTONAME_ATTEMPTS_MAX + 2; i++) await send(chat);

		assert.strictEqual(namer_calls, CHAT_AUTONAME_ATTEMPTS_MAX);
		assert.strictEqual(chat.init_name_status, 'failure');
		assert.strictEqual(chat.init_name_error, 'claude: Overloaded');
		assert.strictEqual(chat.name, 'new chat');
	});

	test('a retry after a transient failure can still succeed', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		const chat = create_chat();
		namer_replies.push(transient(), { ok: true, name: 'second try' });
		await send(chat);
		assert.strictEqual(chat.init_name_status, 'initial');
		assert.strictEqual(chat.init_name_error, 'claude: Overloaded');
		await send(chat);
		assert.strictEqual(chat.name, 'second try');
		assert.strictEqual(chat.init_name_error, null);
	});

	test('stops after one permanent failure', async () => {
		expect_logged_error(
			'[chat.init_name_from_turns] failed to name the chat (attempt 1, giving up)'
		);
		for (const code of [
			JSONRPC_ERROR_CODES.invalid_params,
			JSONRPC_ERROR_CODES.not_found,
			JSONRPC_ERROR_CODES.unauthenticated,
			JSONRPC_ERROR_CODES.forbidden
		]) {
			namer_calls = 0;
			const chat = create_chat();
			namer_replies.push({ ok: false, code, message: 'nope' });
			await send(chat);
			await send(chat);
			assert.strictEqual(namer_calls, 1, `code ${code}`);
			assert.strictEqual(chat.init_name_status, 'failure');
			assert.strictEqual(chat.init_name_error, 'nope');
		}
	});

	test('stops after one upstream 400, 401, 403, or 404', async () => {
		expect_logged_error(
			'[chat.init_name_from_turns] failed to name the chat (attempt 1, giving up)'
		);
		for (const status of [400, 401, 403, 404]) {
			namer_calls = 0;
			const chat = create_chat();
			namer_replies.push(http_error(status));
			await send(chat);
			await send(chat);
			assert.strictEqual(namer_calls, 1, `status ${status}`);
			assert.strictEqual(chat.init_name_status, 'failure');
			assert.strictEqual(chat.init_name_error, `claude: upstream ${status}`);
		}
	});

	test('retries an upstream 408, 429, or 5xx on the next send', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		for (const status of [408, 429, 500, 503, 529]) {
			namer_calls = 0;
			const chat = create_chat();
			namer_replies.push(http_error(status), { ok: true, name: `named ${status}` });
			await send(chat);
			assert.strictEqual(chat.init_name_status, 'initial', `status ${status}`);
			await send(chat);
			assert.strictEqual(namer_calls, 2, `status ${status}`);
			assert.strictEqual(chat.name, `named ${status}`);
		}
	});

	test('makes at most one naming attempt per send across threads', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 2)');
		const chat = create_chat();
		chat.add_thread(app.models.find_by_name('m_slow')!);
		chat.add_thread(app.models.find_by_name('m_slow')!);
		for (let i = 0; i < CHAT_AUTONAME_ATTEMPTS_MAX; i++) namer_replies.push(transient());

		// the fast thread's reply triggers naming, which fails before the slow threads reply
		const slow_reply = Promise.withResolvers<void>();
		hold_slow = slow_reply.promise;
		const sent = chat.send_to_all('hello');
		await wait();
		assert.strictEqual(namer_calls, 1);
		assert.strictEqual(chat.init_name_status, 'initial');
		slow_reply.resolve();
		assert.strictEqual(await sent, 3);
		await wait();
		assert.strictEqual(namer_calls, 1, 'the slow replies of the same send do not retry');

		hold_slow = null;
		await chat.send_to_all('again');
		await wait();
		assert.strictEqual(namer_calls, 2, 'the next send retries once');
	});

	test('makes at most one naming attempt per send when sends overlap', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 2)');
		const chat = create_chat();
		chat.add_thread(app.models.find_by_name('m_slow')!);
		for (let i = 0; i < CHAT_AUTONAME_ATTEMPTS_MAX; i++) namer_replies.push(transient());

		const slow_reply = Promise.withResolvers<void>();
		hold_slow = slow_reply.promise;
		const first = chat.send_to_all('one');
		await wait();
		assert.strictEqual(namer_calls, 1);

		// the slow thread is still replying to the first send, so this goes to the fast one alone
		assert.strictEqual(await chat.send_to_all('two'), 1);
		await wait();
		assert.strictEqual(namer_calls, 2);

		slow_reply.resolve();
		await first;
		await wait();
		assert.strictEqual(namer_calls, 2, 'the slow reply of the first send does not retry');
	});

	test('a later send’s attempt leaves an overlapping earlier send its own', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		const chat = create_chat(undefined, 'm_slow');
		chat.add_thread(app.models.find_by_name('m')!);
		namer_replies.push(transient(), { ok: true, name: 'from the first' });

		const slow_reply = Promise.withResolvers<void>();
		hold_slow = slow_reply.promise;
		const first = chat.send_to_thread(chat.thread_ids[0]!, 'one');
		await chat.send_to_thread(chat.thread_ids[1]!, 'two');
		await wait();
		assert.strictEqual(namer_calls, 1);

		slow_reply.resolve();
		await first;
		await wait();
		assert.strictEqual(namer_calls, 2);
		assert.strictEqual(chat.name, 'from the first');
	});

	test('renaming clears a naming failure, and later failures are not recorded', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		const chat = create_chat();
		namer_replies.push(transient());
		await send(chat);
		assert.strictEqual(chat.init_name_error, 'claude: Overloaded');
		chat.rename('mine');
		assert.strictEqual(chat.init_name_error, null);

		// a failure landing after a rename made mid-request
		const other = create_chat();
		const namer_reply = Promise.withResolvers<void>();
		hold_namer = namer_reply.promise;
		namer_replies.push(transient());
		const sent = send(other);
		await wait();
		other.rename('also mine');
		namer_reply.resolve();
		await sent;
		await wait();
		assert.strictEqual(other.init_name_error, null);
		assert.strictEqual(other.init_name_attempts, 0);
		assert.strictEqual(other.name, 'also mine');
	});

	test('an empty naming reply counts as a failed attempt', async () => {
		expect_logged_error('[chat.init_name_from_turns] failed to name the chat (attempt 1)');
		const chat = create_chat();
		namer_replies.push({ ok: true, name: '  ' });
		await send(chat);
		assert.strictEqual(chat.name, 'new chat');
		assert.strictEqual(chat.init_name_attempts, 1);
		assert.strictEqual(chat.init_name_status, 'initial');
	});

	test('never renames a chat the user renamed', async () => {
		const chat = create_chat();
		chat.rename('my chat');
		assert.ok(!chat.autoname);
		await send(chat);
		assert.strictEqual(namer_calls, 0);
		assert.strictEqual(chat.name, 'my chat');
	});

	test('keeps a rename made while naming is in flight', async () => {
		const chat = create_chat();
		const namer_reply = Promise.withResolvers<void>();
		hold_namer = namer_reply.promise;
		const sent = send(chat);
		await wait();
		assert.strictEqual(namer_calls, 1);
		chat.rename('mine');
		namer_reply.resolve();
		await sent;
		await wait();
		assert.strictEqual(chat.name, 'mine');
	});

	test('renaming to the same name keeps auto-naming on', () => {
		const chat = create_chat();
		chat.rename(chat.name);
		assert.ok(chat.autoname);
	});

	test('a chat added with a name is not auto-named', async () => {
		const chat = create_chat('project notes');
		assert.ok(!chat.autoname);
		await send(chat);
		assert.strictEqual(namer_calls, 0);
		assert.strictEqual(chat.name, 'project notes');
	});

	test('autoname round-trips through json', () => {
		allow_logged_error(
			'registry already has a different cell instance',
			'the test builds a second cell with an id already registered'
		);
		allow_logged_error(
			'item already exists in collection with id',
			'the round trip adds the chat again under the id it already has'
		);
		const chat = create_chat();
		chat.rename('x');
		const restored = app.chats.add(chat.json);
		assert.ok(!restored.autoname);
		const fresh = app.chats.add({ ...create_chat().json, name: 'y', autoname: true });
		assert.ok(fresh.autoname);
	});

	test('a duplicate keeps its name when the original was named', async () => {
		const chat = create_chat();
		namer_replies.push({ ok: true, name: 'original' });
		await send(chat);
		const duplicate = app.chats.duplicate(chat);
		assert.strictEqual(duplicate.name, 'original 2');
		assert.ok(!duplicate.autoname);
		await send(duplicate);
		assert.strictEqual(namer_calls, 1);
		assert.strictEqual(duplicate.name, 'original 2');
	});

	test('a duplicate of a default-named chat can still be auto-named', async () => {
		const duplicate = app.chats.duplicate(create_chat());
		assert.ok(duplicate.autoname);
		namer_replies.push({ ok: true, name: 'fresh name' });
		await send(duplicate);
		assert.strictEqual(duplicate.name, 'fresh name');
	});
});

describe('Chat auto-naming across providers', () => {
	test('names through the naming model when it shares the thread provider', async () => {
		const chat = create_chat();
		namer_replies.push({ ok: true, name: 'same provider' });
		await send(chat);
		assert.deepEqual(namer_providers, ['claude']);
		assert.strictEqual(chat.name, 'same provider');
	});

	test('sends nothing for naming when the thread is on another provider', async () => {
		assert.ok(!app.chats.autoname_across_providers);
		const chat = create_chat(undefined, 'm_gpt');
		await send(chat);
		await send(chat);
		assert.strictEqual(namer_calls, 0);
		assert.strictEqual(chat.name, 'new chat');
		assert.ok(chat.autoname);
		assert.strictEqual(chat.init_name_status, 'initial');
		assert.strictEqual(chat.init_name_attempts, 0);
		assert.strictEqual(chat.init_name_error, null);

		// the default name stays the user's to change
		chat.rename('by hand');
		assert.strictEqual(chat.name, 'by hand');
	});

	test('crosses providers when the setting allows it', async () => {
		app.chats.autoname_across_providers = true;
		const chat = create_chat(undefined, 'm_gpt');
		namer_replies.push({ ok: true, name: 'crossed' });
		await send(chat);
		assert.deepEqual(namer_providers, ['claude']);
		assert.strictEqual(chat.name, 'crossed');
	});

	test('init_name_from_turns refuses another provider unless allowed', async () => {
		const chat = create_chat();
		await chat.init_name_from_turns('hello', 'reply', 'chatgpt');
		await chat.init_name_from_turns('hello', 'reply', undefined);
		assert.strictEqual(namer_calls, 0);
		assert.strictEqual(chat.init_name_status, 'initial');

		app.chats.autoname_across_providers = true;
		namer_replies.push({ ok: true, name: 'allowed' });
		await chat.init_name_from_turns('hello', 'reply', 'chatgpt');
		assert.strictEqual(namer_calls, 1);
		assert.strictEqual(chat.name, 'allowed');
	});

	test('a send names from the reply of a thread on the naming provider', async () => {
		const chat = create_chat(undefined, 'm_gpt');
		chat.add_thread(app.models.find_by_name('m_slow')!);
		namer_replies.push({ ok: true, name: 'from claude' });

		// the other provider's reply lands first and is passed over
		const slow_reply = Promise.withResolvers<void>();
		hold_slow = slow_reply.promise;
		const sent = chat.send_to_all('hello');
		await wait();
		assert.strictEqual(namer_calls, 0);
		slow_reply.resolve();
		assert.strictEqual(await sent, 2);
		await wait();
		assert.deepEqual(namer_providers, ['claude']);
		assert.strictEqual(chat.name, 'from claude');
	});

	test('the setting round-trips through json and defaults to off', () => {
		app.chats.autoname_across_providers = true;
		assert.ok(app.chats.json.autoname_across_providers);
		app.chats.set_json({ ...app.chats.json, autoname_across_providers: false });
		assert.ok(!app.chats.autoname_across_providers);
		app.chats.set_json({});
		assert.ok(!app.chats.autoname_across_providers);
	});

	test('follows the naming model to its provider', async () => {
		app.models.find_by_name(NAMER)!.provider_name = 'chatgpt';
		const claude_chat = create_chat();
		await send(claude_chat);
		assert.strictEqual(namer_calls, 0);

		const gpt_chat = create_chat(undefined, 'm_gpt');
		namer_replies.push({ ok: true, name: 'via chatgpt' });
		await send(gpt_chat);
		assert.deepEqual(namer_providers, ['chatgpt']);
		assert.strictEqual(gpt_chat.name, 'via chatgpt');
	});
});
