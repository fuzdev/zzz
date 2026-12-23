// @vitest-environment jsdom

import { test, describe, beforeEach, assert } from 'vitest';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { JSONRPC_ERROR_CODES } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { TERMINAL_PANEL_ATTRIBUTE } from '#lib/terminal_panel.ts';
import { TERMINAL_DISPLAY_TEXT_MAX_LENGTH } from '#lib/action_specs.ts';
import { TERMINAL_INPUT_PENDING_MAX_LENGTH } from '#lib/terminal_helpers.ts';

import { calls_of, stub_terminal_api, type StubbedTerminalCall } from './terminal_test_helpers.ts';
import { flush } from './test_helpers.ts';
import { result_ok, result_error } from './api_test_helpers.ts';

let app: Frontend;
let calls: Array<StubbedTerminalCall>;

beforeEach(() => {
	app = new Frontend();
	calls = stub_terminal_api(app);
});

const last_call = (method: StubbedTerminalCall['method']): StubbedTerminalCall =>
	calls_of(calls, method).at(-1)!;

describe('Terminals.create', () => {
	test('adds a starting terminal, spawns a shell, then types the command', async () => {
		const created = app.terminals.create({ command: 'echo', args: ['hi'] });
		const terminal = app.terminals.items.values[0]!;
		assert.strictEqual(terminal.status, 'starting');
		assert.deepEqual(last_call('terminal_create').input, {
			command: 'sh',
			args: [],
			display: { name: '', command: 'echo', args: ['hi'] }
		});

		const terminal_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		assert.strictEqual(await created, terminal);
		assert.strictEqual(terminal.status, 'running');
		assert.strictEqual(terminal.terminal_id, terminal_id);
		assert.strictEqual(app.terminals.get_by_terminal_id(terminal_id), terminal);
		assert.strictEqual(last_call('terminal_data_send').input.data, 'echo hi\n');
	});

	test('records a spawn failure on the terminal', async () => {
		const created = app.terminals.create({ command: 'ls' });
		last_call('terminal_create').resolve(
			result_error(JSONRPC_ERROR_CODES.internal_error, 'no pty')
		);
		const terminal = await created;
		assert.strictEqual(terminal.status, 'failed');
		assert.include(terminal.error_message, 'no pty');
		assert.strictEqual(calls_of(calls, 'terminal_data_send').length, 0);
	});

	test('adopts output and exit that arrived before the create response', async () => {
		const created = app.terminals.create({ command: 'true' });
		const terminal_id = create_uuid();
		app.terminals.receive_output(terminal_id, '$ ', 2);
		app.terminals.receive_exited(terminal_id, 3);
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		const terminal = await created;
		assert.strictEqual(terminal.output.text, '$ ');
		assert.strictEqual(terminal.status, 'exited');
		assert.strictEqual(terminal.exit_code, 3);
		assert.strictEqual(calls_of(calls, 'terminal_data_send').length, 0);
	});

	test('discards input queued while starting when the exit beat the create reply', async () => {
		const created = app.terminals.create({ command: 'true' });
		const terminal = app.terminals.items.values[0]!;
		terminal.send_input('typed early\n');
		const terminal_id = create_uuid();
		app.terminals.receive_exited(terminal_id, 0);
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		await created;
		await flush();
		assert.strictEqual(terminal.status, 'exited');
		assert.strictEqual(terminal.terminal_id, terminal_id);
		assert.strictEqual(calls_of(calls, 'terminal_data_send').length, 0);
	});

	test('types the command line ahead of input sent while starting', async () => {
		const created = app.terminals.create({ command: 'gro', args: ['check'] });
		const terminal = app.terminals.items.values[0]!;
		terminal.send_input('y\n');
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		await created;
		assert.strictEqual(last_call('terminal_data_send').input.data, 'gro check\ny\n');
	});

	test('caps the output held for an unknown terminal id', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const terminal_id = create_uuid();
		for (let i = 0; i < 100; i++) {
			app.terminals.receive_output(terminal_id, 'x'.repeat(1023) + '\n', (i + 1) * 1024);
		}
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		const terminal = await created;
		assert.isAtMost(terminal.output.length, 64 * 1024);
		assert.isAbove(terminal.output.length, 0);
		// the dropped early output carries over, so the view shows the truncation note
		assert.ok(terminal.attach_output(() => undefined).truncated);
	});

	test('ignores output for unknown terminals when nothing is spawning', async () => {
		const created = app.terminals.create({ command: 'ls' });
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		await created;
		const other_id = create_uuid();
		app.terminals.receive_output(other_id, 'not ours', 8);
		// a later spawn that happens to get this id doesn't see the stale output
		const second = app.terminals.create({ command: 'ls' });
		last_call('terminal_create').resolve(result_ok({ terminal_id: other_id }));
		assert.strictEqual((await second).output.text, '');
	});

	test('closes the process of a terminal removed while starting', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const terminal = app.terminals.items.values[0]!;
		await app.terminals.remove(terminal);
		assert.strictEqual(app.terminals.items.size, 0);

		const terminal_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		await created;
		assert.strictEqual(last_call('terminal_close').input.terminal_id, terminal_id);
		assert.isUndefined(app.terminals.get_by_terminal_id(terminal_id));
	});
});

describe('Terminals output and exit without a mounted view', () => {
	const create_running = async () => {
		const created = app.terminals.create({ command: 'ls' });
		const terminal_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		return { terminal: await created, terminal_id };
	};

	test('buffers output and replays it to a view attached later', async () => {
		const { terminal, terminal_id } = await create_running();
		app.terminals.receive_output(terminal_id, 'one ', 4);
		app.terminals.receive_output(terminal_id, 'two ', 8);

		// the buffered history is returned for replay, apart from the live stream
		const received: Array<string> = [];
		const first = terminal.attach_output((data) => received.push(data));
		assert.strictEqual(first.buffered, 'one two ');
		assert.ok(!first.truncated);
		assert.deepEqual(received, []);

		app.terminals.receive_output(terminal_id, 'three', 13);
		assert.deepEqual(received, ['three']);

		first.detach();
		app.terminals.receive_output(terminal_id, ' four', 18);
		assert.deepEqual(received, ['three']);

		// a remounted view replays everything, including what arrived while detached
		const second = terminal.attach_output(() => undefined);
		assert.strictEqual(second.buffered, 'one two three four');
	});

	test('records a natural exit with its code', async () => {
		const { terminal, terminal_id } = await create_running();
		app.terminals.receive_exited(terminal_id, 2);
		assert.strictEqual(terminal.status, 'exited');
		assert.strictEqual(terminal.exit_code, 2);
	});
});

describe('Terminal.close', () => {
	const create_running = async () => {
		const created = app.terminals.create({ command: 'ls' });
		const terminal_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		return { terminal: await created, terminal_id };
	};

	test('marks the terminal closed with the exit code from the response', async () => {
		const { terminal, terminal_id } = await create_running();
		const closing = terminal.close();
		assert.ok(terminal.closing);
		assert.strictEqual(last_call('terminal_close').input.terminal_id, terminal_id);
		last_call('terminal_close').resolve(result_ok({ exit_code: 143 }));
		await closing;
		assert.strictEqual(terminal.status, 'closed');
		assert.strictEqual(terminal.exit_code, 143);
		assert.ok(!terminal.closing);
	});

	test('marks the terminal closed with an unknown code when the process outlived the grace', async () => {
		const { terminal } = await create_running();
		const closing = terminal.close();
		last_call('terminal_close').resolve(result_ok({ exit_code: null }));
		await closing;
		assert.strictEqual(terminal.status, 'closed');
		assert.isNull(terminal.exit_code);
	});

	test('keeps a natural exit that raced the close', async () => {
		const { terminal, terminal_id } = await create_running();
		const closing = terminal.close();
		app.terminals.receive_exited(terminal_id, 0);
		last_call('terminal_close').resolve(result_ok({ exit_code: null }));
		await closing;
		assert.strictEqual(terminal.status, 'exited');
		assert.strictEqual(terminal.exit_code, 0);
	});

	test('surfaces a failed close and stays running', async () => {
		const { terminal } = await create_running();
		const closing = terminal.close();
		last_call('terminal_close').resolve(result_error(JSONRPC_ERROR_CODES.internal_error, 'nope'));
		await closing;
		assert.strictEqual(terminal.status, 'running');
		assert.include(terminal.error_message, 'nope');
		assert.ok(!terminal.closing);
	});

	test('closes without an error when the backend no longer has the process', async () => {
		const { terminal } = await create_running();
		const closing = terminal.close();
		last_call('terminal_close').resolve(
			result_error(JSONRPC_ERROR_CODES.not_found, 'terminal not found')
		);
		await closing;
		assert.strictEqual(terminal.status, 'closed');
		assert.isNull(terminal.exit_code);
		assert.isNull(terminal.error_message);
		assert.ok(!terminal.closing);
	});

	test('does nothing once the process ended', async () => {
		const { terminal, terminal_id } = await create_running();
		app.terminals.receive_exited(terminal_id, 0);
		await terminal.close();
		assert.strictEqual(calls_of(calls, 'terminal_close').length, 0);
	});
});

describe('Terminals.restart', () => {
	test('closes a running terminal and respawns it with a new id and cleared output', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const old_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id: old_id }));
		const terminal = await created;
		app.terminals.receive_output(old_id, 'old output', 10);

		const restarting = app.terminals.restart(terminal);
		last_call('terminal_close').resolve(result_ok({ exit_code: 0 }));
		await flush();
		assert.strictEqual(terminal.status, 'starting');
		assert.strictEqual(terminal.output.text, '');
		assert.strictEqual(terminal.run, 1); // one bump per process, so the view remounts once
		assert.isUndefined(app.terminals.get_by_terminal_id(old_id));

		const new_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id: new_id }));
		await restarting;
		assert.strictEqual(terminal.status, 'running');
		assert.strictEqual(terminal.terminal_id, new_id);
		assert.isNull(terminal.exit_code);
		assert.strictEqual(app.terminals.get_by_terminal_id(new_id), terminal);
		assert.strictEqual(app.terminals.items.size, 1);
		assert.strictEqual(terminal.run, 1);

		// the old process' trailing output doesn't leak into the new run
		app.terminals.receive_output(old_id, 'stale', 15);
		assert.strictEqual(terminal.output.text, '');
	});

	test("the new run's input waits for the old process' in-flight send, then goes to the new id", async () => {
		const created = app.terminals.create({ command: 'ls' });
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		const terminal = await created;
		const old_send = last_call('terminal_data_send'); // the command line, still in flight

		const restarting = app.terminals.restart(terminal);
		last_call('terminal_close').resolve(result_ok({ exit_code: 0 }));
		await flush();
		const new_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id: new_id }));
		await restarting;
		assert.strictEqual(calls_of(calls, 'terminal_data_send').length, 1);

		old_send.resolve(result_ok(null));
		await flush();
		const new_send = last_call('terminal_data_send');
		assert.notStrictEqual(new_send, old_send);
		assert.strictEqual(new_send.input.terminal_id, new_id);
		assert.strictEqual(new_send.input.data, 'ls\n');
	});

	test('respawns an exited terminal without closing it', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const old_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id: old_id }));
		const terminal = await created;
		app.terminals.receive_exited(old_id, 0);

		const restarting = app.terminals.restart(terminal);
		assert.strictEqual(calls_of(calls, 'terminal_close').length, 0);
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		await restarting;
		assert.strictEqual(terminal.status, 'running');
	});

	test('does not respawn when the close fails', async () => {
		const created = app.terminals.create({ command: 'ls' });
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		const terminal = await created;

		const restarting = app.terminals.restart(terminal);
		last_call('terminal_close').resolve(result_error(JSONRPC_ERROR_CODES.internal_error, 'x'));
		await restarting;
		assert.strictEqual(calls_of(calls, 'terminal_create').length, 1);
		assert.strictEqual(terminal.status, 'running');
	});
});

describe('Terminals.remove', () => {
	test('removes a terminal whose process the backend no longer has', async () => {
		const created = app.terminals.create({ command: 'ls' });
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		const terminal = await created;

		const removing = app.terminals.remove(terminal);
		last_call('terminal_close').resolve(
			result_error(JSONRPC_ERROR_CODES.not_found, 'terminal not found')
		);
		await removing;
		assert.strictEqual(app.terminals.items.size, 0);
	});

	test('closes a running terminal, then removes and disposes it', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const terminal_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		const terminal = await created;
		assert.ok(app.cell_registry.all.has(terminal.id));

		const removing = app.terminals.remove(terminal);
		last_call('terminal_close').resolve(result_ok({ exit_code: 0 }));
		await removing;
		assert.strictEqual(app.terminals.items.size, 0);
		assert.ok(!app.cell_registry.all.has(terminal.id));
		assert.isUndefined(app.terminals.get_by_terminal_id(terminal_id));
	});

	test('keeps a running terminal whose close fails', async () => {
		const created = app.terminals.create({ command: 'ls' });
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		const terminal = await created;

		const removing = app.terminals.remove(terminal);
		last_call('terminal_close').resolve(result_error(JSONRPC_ERROR_CODES.internal_error, 'x'));
		await removing;
		assert.strictEqual(app.terminals.items.size, 1);
		assert.ok(app.cell_registry.all.has(terminal.id));
	});
});

describe('the panel intents', () => {
	test('terminal_open spawns a shell where asked, typing nothing, and shows it focused', async () => {
		const focus_requests = app.terminals.focus_requests;
		const { id } = app.intents.terminal_open({ cwd: '/w/a' });
		assert.deepEqual(
			last_call('terminal_create').input,
			{ args: [], cwd: '/w/a' },
			'no command: the daemon starts the user’s shell'
		);
		const terminal = app.terminals.items.get(id!)!;
		assert.strictEqual(app.terminals.active, terminal);
		assert.isTrue(app.workspace.panes.panel.show);
		assert.strictEqual(app.terminals.focus_requests, focus_requests + 1);
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		await flush();
		assert.strictEqual(terminal.status, 'running');
		assert.strictEqual(terminal.display_label, '/w/a', 'named by its folder');
		assert.strictEqual(calls_of(calls, 'terminal_data_send').length, 0);
	});

	test('terminal_open with no project starts in the daemon’s folder', () => {
		app.intents.terminal_open();
		assert.deepEqual(last_call('terminal_create').input, { args: [] });
	});

	test('a failed spawn names the folder, not an empty command', async () => {
		const { id } = app.intents.terminal_open({ cwd: '/w/gone' });
		last_call('terminal_create').resolve(
			result_error(JSONRPC_ERROR_CODES.internal_error, 'no such directory')
		);
		await flush();
		assert.strictEqual(
			app.terminals.items.get(id!)!.error_message,
			'failed to start a shell in /w/gone: no such directory'
		);
	});

	test('a terminal with a command is named by it', () => {
		const terminal = app.terminals.add({ command: 'ls', args: [' -la'], cwd: '/w/a' });
		assert.strictEqual(terminal.display_label, '$ ls -la');
	});

	test('terminal_preset_run starts the preset, focuses it while it runs, restarts it once ended', async () => {
		const preset = app.terminal_presets.add({
			name: 'check',
			command: 'gro',
			args: ['check'],
			cwd: '/w/a'
		});
		const { id } = app.intents.terminal_preset_run({ preset_id: preset.id });
		const terminal = app.terminals.items.get(id!)!;
		assert.strictEqual(terminal.preset_id, preset.id);
		assert.deepEqual(last_call('terminal_create').input, {
			command: 'sh',
			args: [],
			cwd: '/w/a',
			display: { name: 'check', command: 'gro', args: ['check'], preset_id: preset.id }
		});
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		await flush();
		assert.strictEqual(last_call('terminal_data_send').input.data, 'gro check\n');

		app.intents.terminal_open({ cwd: '/w/b' });
		assert.notStrictEqual(app.terminals.active, terminal);
		const creates = calls_of(calls, 'terminal_create').length;
		assert.deepEqual(app.intents.terminal_preset_run({ preset_id: preset.id }), { id });
		assert.strictEqual(app.terminals.active, terminal, 'running, it is shown');
		assert.strictEqual(calls_of(calls, 'terminal_create').length, creates, 'not run twice');

		terminal.receive_exited(0);
		assert.deepEqual(app.intents.terminal_preset_run({ preset_id: preset.id }), { id });
		assert.strictEqual(terminal.status, 'starting', 'ended, the same terminal runs again');
		assert.strictEqual(app.terminals.items.size, 2);
		assert.strictEqual(calls_of(calls, 'terminal_create').length, creates + 1);

		assert.deepEqual(app.intents.terminal_preset_run({ preset_id: create_uuid() }), { id: null });
	});

	test('terminal_select shows a terminal; an unknown one is not found', () => {
		const a = app.terminals.add({ command: 'a' });
		app.terminals.add({ command: 'b' });
		assert.strictEqual(app.terminals.active, a, 'with none chosen, the first');
		const b = app.terminals.items.values[1]!;
		assert.deepEqual(app.intents.terminal_select({ id: b.id }), { found: true });
		assert.strictEqual(app.terminals.active, b);
		assert.isTrue(app.workspace.panes.panel.show);
		assert.deepEqual(app.intents.terminal_select({ id: create_uuid() }), { found: false });
		assert.strictEqual(app.terminals.active, b);
	});

	test('terminal_remove of the shown terminal shows the next, else the one before', async () => {
		const [a, b, c] = ['a', 'b', 'c'].map((command) =>
			app.terminals.add({ command, status: 'exited' })
		);
		app.intents.terminal_select({ id: b!.id });
		assert.isTrue((await app.intents.terminal_remove({ id: b!.id })).ok);
		assert.strictEqual(app.terminals.active, c);
		await app.intents.terminal_remove({ id: c!.id });
		assert.strictEqual(app.terminals.active, a);
		await app.intents.terminal_remove({ id: a!.id });
		assert.strictEqual(app.terminals.active, undefined);
		assert.strictEqual(app.workspace.active_terminal_id, null);
		const result = await app.intents.terminal_remove({ id: a!.id });
		assert.ok(result.ok);
		assert.deepEqual(result.value, { found: false });
	});

	test('a remove or restart whose close fails is the intent’s error', async () => {
		const terminal = app.terminals.add({ command: 'ls' });
		terminal.start(create_uuid());
		const removing = app.intents.terminal_remove({ id: terminal.id });
		last_call('terminal_close').resolve(result_error(JSONRPC_ERROR_CODES.internal_error, 'stuck'));
		const removed = await removing;
		assert.isFalse(removed.ok);
		assert.include(removed.error.message, 'stuck');
		assert.ok(app.terminals.items.has(terminal.id), 'kept, so the process stays reachable');

		const restarting = app.intents.terminal_restart({ id: terminal.id });
		last_call('terminal_close').resolve(result_error(JSONRPC_ERROR_CODES.internal_error, 'stuck'));
		const restarted = await restarting;
		assert.isFalse(restarted.ok);
		assert.strictEqual(terminal.status, 'running');
	});

	test('a restart whose spawn fails is the intent’s error', async () => {
		const terminal = app.terminals.add({ command: 'ls', status: 'exited' });
		const restarting = app.intents.terminal_restart({ id: terminal.id });
		last_call('terminal_create').resolve(
			result_error(JSONRPC_ERROR_CODES.internal_error, 'no pty')
		);
		const result = await restarting;
		assert.isFalse(result.ok);
		assert.include(result.error.message, 'no pty');
	});

	test('terminal_preset_run passes over its terminal while it closes, starting another', () => {
		const preset = app.terminal_presets.add({ name: 'p', command: 'p' });
		const closing = app.terminals.add({ command: 'p', preset_id: preset.id });
		closing.start(create_uuid());
		void closing.close();
		assert.isTrue(closing.closing);
		const { id } = app.intents.terminal_preset_run({ preset_id: preset.id });
		assert.notStrictEqual(id, closing.id);
		assert.strictEqual(app.terminals.items.size, 2);
	});

	test('terminal_restart respawns the terminal', async () => {
		const terminal = app.terminals.add({ command: 'ls', status: 'exited' });
		const restarting = app.intents.terminal_restart({ id: terminal.id });
		assert.strictEqual(terminal.status, 'starting');
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		const result = await restarting;
		assert.ok(result.ok);
		assert.deepEqual(result.value, { found: true });
		assert.strictEqual(terminal.status, 'running');
	});

	test('a restart that worked isn’t an error when input typed while it started was dropped', async () => {
		const terminal = app.terminals.add({ command: 'ls', status: 'exited' });
		const restarting = app.intents.terminal_restart({ id: terminal.id });
		terminal.send_input('x'.repeat(TERMINAL_INPUT_PENDING_MAX_LENGTH + 1));
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		const result = await restarting;
		assert.include(terminal.error_message, 'input dropped');
		assert.strictEqual(terminal.status, 'running');
		assert.ok(result.ok);
		assert.deepEqual(result.value, { found: true });
	});

	test('terminal_toggle shows the shown terminal, or opens one, and hides the panel when asked', () => {
		assert.deepEqual(app.intents.terminal_toggle(), { show: true });
		assert.strictEqual(app.terminals.items.size, 1, 'none to show, so one opens');
		assert.isTrue(app.workspace.panes.panel.show);
		assert.deepEqual(app.intents.terminal_toggle({ show: false }), { show: false });
		assert.isFalse(app.workspace.panes.panel.show);
		const focus_requests = app.terminals.focus_requests;
		assert.deepEqual(app.intents.terminal_toggle(), { show: true });
		assert.strictEqual(app.terminals.items.size, 1, 'the one there is shown');
		assert.strictEqual(app.terminals.focus_requests, focus_requests + 1);
	});

	test('terminal_toggle hides the panel when the focus is in it', () => {
		app.intents.panel_toggle({ show: true });
		const panel = document.createElement('div');
		panel.setAttribute(TERMINAL_PANEL_ATTRIBUTE, '');
		const button = document.createElement('button');
		panel.append(button);
		document.body.append(panel);
		try {
			button.focus();
			assert.deepEqual(app.intents.terminal_toggle(), { show: false });
			assert.isFalse(app.workspace.panes.panel.show);
		} finally {
			panel.remove();
		}
	});
});

describe('adopting the backend’s terminals', () => {
	const info = (terminal_id: string, display?: object, cwd?: string) => ({
		terminal_id: terminal_id as never,
		...(cwd === undefined ? {} : { cwd }),
		...(display === undefined ? {} : { display: display as never })
	});

	test('a listed terminal none here has is adopted, named by its display, in the list’s order', async () => {
		const preset_id = create_uuid();
		const [t1, t2] = [create_uuid(), create_uuid()];
		app.terminals.reconcile(
			[info(t1, { name: 'check', command: 'gro', args: ['check'], preset_id }, '/w/a'), info(t2)],
			new Set(),
			'lost'
		);
		const [a, b] = app.terminals.items.values;
		assert.strictEqual(a!.terminal_id, t1);
		assert.strictEqual(a!.status, 'running');
		assert.strictEqual(a!.display_label, '$ gro check');
		assert.strictEqual(a!.preset_id, preset_id);
		assert.strictEqual(a!.cwd, '/w/a');
		assert.isTrue(a!.output.dropped, 'its earlier output is gone, and a view says so');
		assert.strictEqual(b!.display_label, 'shell');
		assert.strictEqual(app.terminals.get_by_terminal_id(t2), b);

		// listed again, it's the same one
		app.terminals.reconcile([info(t1), info(t2)], new Set([t1, t2]), 'lost');
		assert.strictEqual(app.terminals.items.size, 2);

		// its acks wait for the first chunk on this connection, which says where that output starts
		await flush();
		assert.strictEqual(calls_of(calls, 'terminal_ack').length, 0);
		app.terminals.receive_output(t1, 'x', 5000);
		await flush();
		assert.deepEqual(
			calls_of(calls, 'terminal_ack').map((call) => call.input),
			[{ terminal_id: t1, bytes: 5000 }]
		);
	});

	test('adoption waits out a spawn in flight, so the spawning terminal isn’t taken twice', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const terminal_id = create_uuid();
		const other = create_uuid();
		app.terminals.reconcile([info(terminal_id), info(other)], new Set(), 'lost');
		assert.strictEqual(app.terminals.items.size, 1, 'nothing adopted while spawning');
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		await created;
		assert.strictEqual(app.terminals.items.size, 2);
		assert.strictEqual(app.terminals.items.values[0]!.terminal_id, terminal_id);
		assert.strictEqual(app.terminals.items.values[1]!.terminal_id, other);
	});

	test('one that exited before its snapshot arrived is not adopted as running', () => {
		const terminal_id = create_uuid();
		app.terminals.receive_exited(terminal_id, 0);
		app.terminals.reconcile([info(terminal_id)], new Set(), 'lost');
		assert.strictEqual(app.terminals.items.size, 0);
	});

	test('a waiting adoption takes the output and exit that arrived during the spawn', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const [exited, running, unlisted] = [create_uuid(), create_uuid(), create_uuid()];
		app.terminals.reconcile([info(exited), info(running)], new Set(), 'lost');
		app.terminals.receive_output(exited, 'bye', 3);
		app.terminals.receive_exited(exited, 7);
		app.terminals.receive_output(running, 'hi', 2000);
		app.terminals.receive_exited(unlisted, 0);
		last_call('terminal_create').resolve(result_ok({ terminal_id: create_uuid() }));
		await created;
		const adopted_exited = app.terminals.get_by_terminal_id(exited)!;
		assert.strictEqual(adopted_exited.status, 'exited');
		assert.strictEqual(adopted_exited.exit_code, 7);
		assert.include(adopted_exited.output.text, 'bye');
		const adopted_running = app.terminals.get_by_terminal_id(running)!;
		assert.strictEqual(adopted_running.status, 'running');
		assert.include(adopted_running.output.text, 'hi');
		await flush();
		assert.deepEqual(
			calls_of(calls, 'terminal_ack')
				.map((call) => call.input)
				.filter((input) => input.terminal_id === running),
			[{ terminal_id: running, bytes: 2000 }],
			'its held output says where this connection’s starts'
		);
		// an exit for one no snapshot listed is gone, so a later stale one doesn't adopt it
		app.terminals.reconcile([info(unlisted)], new Set(), 'lost');
		assert.isUndefined(app.terminals.get_by_terminal_id(unlisted));
	});

	test('a terminal this client removed is never adopted back from a stale snapshot', async () => {
		const created = app.terminals.create({ command: 'ls' });
		const terminal_id = create_uuid();
		last_call('terminal_create').resolve(result_ok({ terminal_id }));
		const terminal = await created;
		const removing = app.terminals.remove(terminal);
		last_call('terminal_close').resolve(result_ok({ exit_code: 0 }));
		await removing;
		app.terminals.reconcile([info(terminal_id)], new Set(), 'lost');
		assert.strictEqual(app.terminals.items.size, 0);
	});

	test('a spawn sends its display, none for a bare shell, none past the bounds', () => {
		const preset_id = create_uuid();
		void app.terminals.create({ name: 'n', command: 'gro', args: ['check'], preset_id });
		assert.deepEqual(last_call('terminal_create').input.display, {
			name: 'n',
			command: 'gro',
			args: ['check'],
			preset_id
		});
		void app.terminals.create({ cwd: '/w' });
		assert.notProperty(last_call('terminal_create').input, 'display');
		void app.terminals.create({ command: 'x'.repeat(TERMINAL_DISPLAY_TEXT_MAX_LENGTH + 1) });
		assert.notProperty(last_call('terminal_create').input, 'display', 'the command still runs');
	});
});
