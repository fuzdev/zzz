// @vitest-environment jsdom

import { test, describe, beforeEach, afterEach, assert, vi } from 'vitest';
import { wait } from '@fuzdev/fuz_util/async.ts';
import { create_uuid, type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { EditorGroupJson } from '#lib/editor_group.svelte.ts';
import { Turn } from '#lib/turn.svelte.ts';
import { get_datetime_now } from '#lib/datetime.ts';
import { to_editor_tab_kind } from '#lib/editor_tab_kinds.ts';
import type { EditorTabAddress } from '#lib/action_specs.ts';

import { DiskfileDirectoryPath } from '#lib/diskfile_types.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';

let app: Frontend;

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(
		new Frontend({ models: [{ name: 'm', provider_name: 'claude' }] })
	);
});

afterEach(() => {
	app.dispose();
	vi.restoreAllMocks();
});

const tab_keys = (): Array<EditorTabAddress> =>
	app.editor.active_group.ordered_tabs.map((t) => t.address);

const present = (address: EditorTabAddress) => to_editor_tab_kind(address).present(app, address);

describe('chat and view tabs', () => {
	test('`tab_open` previews a chat, then a view replaces it; `permanent` keeps one', () => {
		const chat = app.chats.add();
		const { active_group: group } = app.editor;
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id } });
		assert.deepEqual(tab_keys(), [{ kind: 'chat', id: chat.id }]);
		assert.strictEqual(group.preview_tab?.address.kind, 'chat');
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' } });
		assert.deepEqual(tab_keys(), [{ kind: 'view', view: 'settings' }], 'the preview replaced');
		app.intents.tab_open({ tab: { kind: 'view', view: 'settings' }, permanent: true });
		assert.strictEqual(group.preview_tab, undefined, 'the preview kept');
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id } });
		assert.deepEqual(tab_keys(), [
			{ kind: 'view', view: 'settings' },
			{ kind: 'chat', id: chat.id }
		]);
		assert.strictEqual(group.selected_tab?.address.kind, 'chat');
	});

	test('`tab_open` refuses a view id of the wrong form, and opens a missing chat as deleted', () => {
		const call = (tab: EditorTabAddress) => () => app.intents.tab_open({ tab });
		assert.throws(
			call({ kind: 'view', view: 'settings', id: 'x' }),
			'the settings view takes no id'
		);
		assert.throws(
			call({ kind: 'view', view: 'prompts', id: 'x' }),
			"the prompts view's id is a uuid"
		);
		assert.throws(call({ kind: 'view', view: 'models', id: '' }), "the models view's id is a name");
		assert.strictEqual(app.recent_intents.entries.at(-1)?.outcome, 'failed');
		assert.deepEqual(tab_keys(), []);
		// a chat that isn't there opens, saying so — a dead location is shown, not skipped
		const missing = { kind: 'chat', id: create_uuid() } as const;
		app.intents.tab_open({ tab: missing, permanent: true });
		assert.deepEqual(tab_keys(), [missing]);
		assert.isTrue(present(missing).struck);
		app.intents.tab_close({ tab: missing });
		// a view's thing by its name, and a prompt by its id, open
		app.intents.tab_open({ tab: { kind: 'view', view: 'models', id: 'm' }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'view', view: 'prompts', id: create_uuid() } });
		assert.strictEqual(tab_keys().length, 2);
	});

	test('a chat tab reads as its chat, struck once the chat is gone', () => {
		const chat = app.chats.add({ name: 'greetings' });
		const address = { kind: 'chat', id: chat.id } as const;
		assert.strictEqual(present(address).label, 'greetings');
		assert.isFalse(present(address).struck);
		const gone = present({ kind: 'chat', id: create_uuid() });
		assert.isTrue(gone.struck);
		assert.strictEqual(gone.status, 'not found');
	});

	test("a view tab reads as the view, or by id as its thing's name", () => {
		assert.strictEqual(present({ kind: 'view', view: 'settings' }).label, 'settings');
		const model = present({ kind: 'view', view: 'models', id: 'm' });
		assert.strictEqual(model.label, 'm');
		assert.strictEqual(model.title, 'models: m');
		const missing = present({ kind: 'view', view: 'providers', id: 'nope' });
		assert.isTrue(missing.struck);
		assert.strictEqual(missing.label, '[no providers nope]');
	});

	test('deleting a chat closes its tab and drops it from the reopen history', () => {
		const kept = app.chats.add();
		const removed = app.chats.add();
		app.intents.tab_open({ tab: { kind: 'chat', id: kept.id }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'chat', id: removed.id }, permanent: true });
		app.chats.remove(removed.id);
		assert.deepEqual(tab_keys(), [{ kind: 'chat', id: kept.id }]);
		assert.deepEqual(app.intents.tab_reopen_closed(), { tab: null });
	});

	test("sending in a chat keeps its preview tab, as an edit keeps a file's", async () => {
		(app as unknown as { api: unknown }).api = {
			completion_create: async (input: { _meta?: { progressToken: Uuid } }) => {
				const turn = app.cell_registry.all.get(input._meta!.progressToken);
				assert(turn instanceof Turn);
				turn.set_completion_text('reply');
				turn.response = {
					created: get_datetime_now(),
					provider_name: 'claude',
					model: 'm',
					data: {
						type: 'claude',
						value: { content: [{ type: 'text', text: 'reply' }], stop_reason: 'end_turn' }
					}
				};
				return { ok: true, value: {} };
			}
		};
		const chat = app.chats.add();
		chat.add_thread(app.models.find_by_name('m')!);
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id } });
		assert.ok(app.editor.active_group.preview_tab);
		await chat.send_to_thread(chat.thread_ids[0]!, 'hello');
		await wait();
		assert.strictEqual(app.editor.active_group.preview_tab, undefined);
		assert.deepEqual(tab_keys(), [{ kind: 'chat', id: chat.id }]);
	});

	test('a chat or view tab persists in the workspace like a file tab', () => {
		const chat = app.chats.add();
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'view', view: 'models', id: 'm' }, permanent: true });
		const json = JSON.parse(JSON.stringify(app.workspace.json));
		// the stored shape parses back, so a parked workspace restores them
		const group = parse_or_throw(EditorGroupJson, json.groups[0]);
		const tabs = group.items.map((t) => t.address);
		assert.sameDeepMembers(tabs, [
			{ kind: 'chat', id: chat.id },
			{ kind: 'view', view: 'models', id: 'm' }
		]);
	});

	test('a parked chat tab whose chat is deleted comes back struck; a view tab comes back', () => {
		const ROOT = parse_or_throw(DiskfileDirectoryPath, '/ws/');
		app.projects.add({ root: ROOT });
		app.intents.project_activate({ root: ROOT });
		const chat = app.chats.add({ name: 'greetings' });
		app.intents.tab_open({ tab: { kind: 'chat', id: chat.id }, permanent: true });
		app.intents.tab_open({ tab: { kind: 'view', view: 'models', id: 'm' }, permanent: true });
		app.projects.remove_by_root(ROOT);
		assert.deepEqual(tab_keys(), [], 'parked');
		app.chats.remove(chat.id);
		app.projects.add({ root: ROOT });
		app.intents.project_activate({ root: ROOT });
		assert.deepEqual(tab_keys(), [
			{ kind: 'chat', id: chat.id },
			{ kind: 'view', view: 'models', id: 'm' }
		]);
		assert.isTrue(present({ kind: 'chat', id: chat.id }).struck);
	});
});
