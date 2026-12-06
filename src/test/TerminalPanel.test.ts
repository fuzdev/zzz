// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { allow_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import TerminalPanelHarness from './TerminalPanelHarness.svelte';
import { create_test_fuz_terminal_deps } from './fuz_terminal/fuz_terminal_test_helpers.ts';
import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';

// the views never get their module: they stay loading, which is all the panel needs of them
vi.mock('#lib/fuz_terminal_module.ts', () => ({
	load_fuz_terminal_module: () => new Promise<WebAssembly.Module>(() => {})
}));

/** The panel through the real `app.intents` and `app.api` — no transport, so each spawn fails. */

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount> | null;
/** The methods that reached the peer. */
let sent: Array<string>;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	sent = [];
	const peer = app.peer as unknown as { send: (...args: Array<unknown>) => unknown };
	const send = peer.send.bind(peer);
	peer.send = (...args) => {
		const message = args[0] as { method?: string } | undefined;
		if (message?.method) sent.push(message.method);
		return send(...args);
	};
	target = document.createElement('div');
	document.body.append(target);
	mounted = null;
});
afterEach(() => {
	if (mounted) void unmount(mounted);
	target.remove();
	app.dispose();
});

/** A spawn's send fails for want of a transport, and its handler logs it. */
const allow_spawn_failure = (): void => {
	allow_logged_error('no transport available', 'the test runs without a transport');
	allow_logged_error('terminal_create failed', 'the spawn fails for want of a transport');
};

const mount_panel = (): void => {
	const deps = create_test_fuz_terminal_deps(() => new Promise(() => {}));
	mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: TerminalPanelHarness, props: { deps } }
	});
	flushSync();
};

const button_by_label = (label: string): HTMLButtonElement =>
	target.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)!;

const rows = (): Array<string> =>
	Array.from(target.querySelectorAll('.terminal-panel-pick')).map((el) =>
		el.getAttribute('aria-label')!
	);

/** The screens, each `[shown, inert]`. */
const screens = (): Array<[boolean, boolean]> =>
	Array.from(target.querySelectorAll<HTMLElement>('.terminal-panel-screen')).map((el) => [
		el.classList.contains('shown'),
		el.inert
	]);

const intents = (): Array<string> => app.recent_intents.entries.map((entry) => entry.method);

describe('the terminal panel', () => {
	test('empty, it offers a new terminal, which spawns through the api', async () => {
		allow_spawn_failure();
		mount_panel();
		assert.include(to_visible_text(target), 'no terminals');
		target.querySelector<HTMLButtonElement>('.terminal-panel-empty button')!.click();
		flushSync();
		assert.deepEqual(intents(), ['terminal_open']);
		await tick();
		assert.include(sent, 'terminal_create');
		assert.notInclude(to_visible_text(target), 'no terminals');
		assert.strictEqual(screens().length, 1);
	});

	test('every view stays mounted, the shown one alone visible; a row shows its terminal', () => {
		app.terminals.add({ command: 'a', status: 'exited' });
		const b = app.terminals.add({ command: 'b', status: 'exited', exit_code: 1 });
		mount_panel();
		assert.deepEqual(screens(), [
			[true, false],
			[false, true]
		]);
		assert.deepEqual(rows(), ['$ a, exited ?', '$ b, exited 1']);
		target.querySelectorAll<HTMLButtonElement>('.terminal-panel-pick')[1]!.click();
		flushSync();
		assert.strictEqual(app.terminals.active, b);
		assert.deepEqual(screens(), [
			[false, true],
			[true, false]
		]);
		assert.strictEqual(
			target.querySelector('.terminal-panel-pick[aria-current]')?.getAttribute('aria-label'),
			'$ b, exited 1'
		);
		assert.deepEqual(intents(), ['terminal_select']);
	});

	test('the panel lists the active project’s terminals, every view still mounted; a switch swaps them', () => {
		const project = (root: string): ProjectInfoJson => ({
			root: parse_or_throw(DiskfileDirectoryPath, root),
			name: root,
			opened_at: '2026-12-05T00:00:00.000Z',
			kind: 'plain_dir',
			registry_path: null,
			fallback: null,
			entries: [],
			focused: [parse_or_throw(DiskfileDirectoryPath, root)],
			ignored: {},
			rev: 1
		});
		app.projects.add(project('/a/'));
		app.projects.add(project('/b/'));
		app.terminals.add({ command: 'a', cwd: '/a', status: 'exited' });
		const b = app.terminals.add({ command: 'b', cwd: '/b', status: 'exited' });
		app.terminals.add({ command: 'none', status: 'exited' });
		mount_panel();
		assert.deepEqual(rows(), ['$ a, exited ?', '$ none, exited ?']);
		assert.deepEqual(screens(), [
			[true, false],
			[false, true],
			[false, true]
		]);

		app.intents.project_activate({ root: parse_or_throw(DiskfileDirectoryPath, '/b/') });
		flushSync();
		assert.deepEqual(rows(), ['$ b, exited ?', '$ none, exited ?']);
		assert.strictEqual(app.terminals.active, b);
		assert.deepEqual(screens(), [
			[false, true],
			[true, false],
			[false, true]
		]);
		assert.notInclude(to_visible_text(target), 'no terminals');

		app.projects.add(project('/c/'));
		app.intents.project_activate({ root: parse_or_throw(DiskfileDirectoryPath, '/c/') });
		flushSync();
		assert.deepEqual(rows(), ['$ none, exited ?'], 'only no project’s');
	});

	test("a row's remove takes the terminal out of the panel", async () => {
		app.terminals.add({ command: 'a', status: 'exited' });
		mount_panel();
		button_by_label('remove $ a').click();
		await vi.waitFor(() => assert.include(intents(), 'terminal_remove'));
		flushSync();
		assert.strictEqual(app.terminals.items.size, 0);
		assert.include(to_visible_text(target), 'no terminals');
		assert.deepEqual(intents(), ['terminal_remove']);
	});

	test('a focus request focuses the shown terminal, and hiding the panel gives the focus back', async () => {
		const outside = document.body.appendChild(document.createElement('button'));
		try {
			app.terminals.add({ command: 'a', status: 'exited' });
			const b = app.terminals.add({ command: 'b', status: 'exited' });
			mount_panel();
			outside.focus();
			app.intents.terminal_select({ id: b.id });
			flushSync();
			await tick();
			const shown = target.querySelector('.terminal-panel-screen.shown')!;
			assert.ok(shown.contains(document.activeElement), 'the shown view has the focus');
			app.intents.panel_toggle({ show: false });
			flushSync();
			assert.strictEqual(document.activeElement, outside);
		} finally {
			outside.remove();
		}
	});

	test('focus that came into the panel from the page goes nowhere stale when it hides', async () => {
		const outside = document.body.appendChild(document.createElement('button'));
		try {
			const a = app.terminals.add({ command: 'a', status: 'exited' });
			mount_panel();
			outside.focus();
			app.intents.terminal_select({ id: a.id });
			flushSync();
			await tick();
			(document.activeElement as HTMLElement).blur();
			app.intents.terminal_select({ id: a.id });
			flushSync();
			await tick();
			assert.ok(target.contains(document.activeElement));
			app.intents.panel_toggle({ show: false });
			flushSync();
			assert.notStrictEqual(document.activeElement, outside, 'not back to where it was before');
			assert.isFalse(target.contains(document.activeElement));
		} finally {
			outside.remove();
		}
	});

	test('the toolbar hides the panel, and restarts the shown terminal', async () => {
		allow_spawn_failure();
		app.terminals.add({ command: 'a', status: 'exited' });
		app.intents.panel_toggle({ show: true });
		mount_panel();
		button_by_label('restart $ a').click();
		// an async intent is recorded once it settles
		await vi.waitFor(() => assert.include(intents(), 'terminal_restart'));
		button_by_label('hide the panel').click();
		flushSync();
		assert.isFalse(app.workspace.panes.panel.show);
		assert.deepEqual(intents(), ['panel_toggle', 'terminal_restart', 'panel_toggle']);
		assert.include(sent, 'terminal_create', 'the restart spawns');
	});

	test('a terminal moved to the editor leaves the panel, its view with it, and comes back', () => {
		const a = app.terminals.add({ command: 'a', status: 'exited' });
		const b = app.terminals.add({ command: 'b', status: 'exited' });
		app.intents.panel_toggle({ show: true });
		mount_panel();
		assert.strictEqual(screens().length, 2);
		app.intents.terminal_move({ id: a.id, to: 'editor' });
		flushSync();
		assert.deepEqual(rows(), ['$ b, exited ?']);
		assert.deepEqual(screens(), [[true, false]], 'one view: the editor tab’s now');
		assert.strictEqual(app.terminals.active, b);
		app.intents.terminal_move({ id: a.id, to: 'panel' });
		flushSync();
		assert.deepEqual(rows(), ['$ a, exited ?', '$ b, exited ?']);
		assert.deepEqual(screens(), [
			[true, false],
			[false, true]
		]);
	});
});
