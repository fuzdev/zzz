// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { allow_logged_error } from '@fuzdev/fuz_app/testing/logged_errors.ts';
import { WS_CLOSE_CONNECTION_LIMIT } from '@fuzdev/fuz_app/actions/transports.ts';
import {
	install_mock_websocket,
	type MockWebSocketInstall
} from '@fuzdev/fuz_app/testing/mock_websocket.ts';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson, ProjectKind } from '#lib/project_types.ts';
import StatusBar from '#lib/StatusBar.svelte';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';

/** The status bar: the toggles, the project switcher, git, jobs, and the connection. */

// `path_open` and `view_show` read the page
vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/files'), route: { id: '/files' } }
}));

const project_info = (root: string, name: string, kind: ProjectKind): ProjectInfoJson => ({
	root: parse_or_throw(DiskfileDirectoryPath, root),
	name,
	opened_at: '2026-11-16T00:00:00.000Z',
	kind,
	registry_path: kind === 'registry' ? parse_or_throw(DiskfilePath, `${root}repos.toml`) : null,
	fallback: null,
	entries: [],
	focused: [parse_or_throw(DiskfileDirectoryPath, root)],
	ignored: {},
	rev: 1
});

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount> | null;
let project_status_sends: number;
let project_status_params: Array<unknown>;

const mount_bar = (): void => {
	mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: StatusBar, props: {} }
	});
	flushSync();
};

// jsdom has no Web Animations, which the switcher's popover transitions use
const animate_original = Element.prototype.animate as Element['animate'] | undefined;
const animate_stub = function (this: Element): Animation {
	const animation = {
		onfinish: null as (() => void) | null,
		cancel: () => {},
		finished: Promise.resolve()
	};
	queueMicrotask(() => animation.onfinish?.());
	return animation as unknown as Animation;
};

beforeEach(() => {
	Element.prototype.animate = animate_stub;
	app = monkeypatch_zzz_for_tests(new Frontend());
	project_status_sends = 0;
	project_status_params = [];
	// the real `app.api`: count what reaches the peer, which fails each for want of a transport
	const peer = app.peer as unknown as { send: (...args: Array<unknown>) => unknown };
	const send = peer.send.bind(peer);
	peer.send = (...args) => {
		const message = args[0] as { method?: string; params?: unknown } | undefined;
		if (message?.method === 'project_status') {
			project_status_sends++;
			project_status_params.push(message.params);
		}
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
	if (animate_original) {
		Element.prototype.animate = animate_original;
	} else {
		delete (Element.prototype as Partial<Element>).animate;
	}
});

const bar = (): HTMLElement => target.querySelector('footer')!;
const button_by_label = (label: string): HTMLButtonElement =>
	target.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)!;

describe('the status bar', () => {
	test('its toggles show and hide the sidebar and the auxbar through their intents', () => {
		mount_bar();
		const sidebar = button_by_label('hide the sidebar');
		assert.strictEqual(sidebar.getAttribute('aria-pressed'), 'true');
		sidebar.click();
		flushSync();
		assert.isFalse(app.workspace.panes.sidebar.show);
		assert.ok(button_by_label('show the sidebar'));

		const auxbar = button_by_label('show the auxbar');
		assert.strictEqual(auxbar.getAttribute('aria-pressed'), 'false');
		auxbar.click();
		flushSync();
		assert.isTrue(app.workspace.panes.auxbar.show);
		assert.strictEqual(button_by_label('hide the auxbar').getAttribute('aria-pressed'), 'true');
		assert.deepEqual(
			app.recent_intents.entries.map((entry) => entry.method),
			['sidebar_toggle', 'auxbar_toggle']
		);
	});

	test("the panel's toggle shows and hides it, counting the running terminals", () => {
		mount_bar();
		const toggle = button_by_label('show the panel');
		assert.strictEqual(toggle.getAttribute('aria-pressed'), 'false');
		assert.strictEqual(toggle.getAttribute('aria-label'), 'show the panel [Ctrl+J]');
		assert.strictEqual(toggle.textContent.trim(), '', 'no count with none running');
		app.terminals.add({ command: 'a', status: 'running' });
		app.terminals.add({ command: 'b', status: 'running' });
		app.terminals.add({ command: 'c', status: 'exited' });
		// another project's running terminal isn't this window's to count
		app.projects.add(project_info('/a/', 'a', 'plain_dir'));
		app.projects.add(project_info('/b/', 'b', 'plain_dir'));
		app.terminals.add({ command: 'd', cwd: '/b', status: 'running' });
		flushSync();
		assert.strictEqual(toggle.textContent.trim(), '2');
		assert.strictEqual(
			toggle.getAttribute('aria-label'),
			'show the panel — 2 terminals running [Ctrl+J]'
		);
		toggle.click();
		flushSync();
		assert.isTrue(app.workspace.panes.panel.show);
		assert.strictEqual(button_by_label('hide the panel').getAttribute('aria-pressed'), 'true');
		assert.deepEqual(
			app.recent_intents.entries.map((entry) => entry.method),
			['panel_toggle']
		);
	});

	test('says why the URL’s project couldn’t open, until dismissed', () => {
		mount_bar();
		assert.isNull(target.querySelector('[role="alert"]'));
		app.projects.url_notice = {
			message: "can't open the project in the URL, ~/x: not a directory",
			reopen: null
		};
		flushSync();
		const alert = target.querySelector('[role="alert"]')!;
		assert.include(
			to_visible_text(alert),
			"can't open the project in the URL, ~/x: not a directory"
		);
		assert.notInclude(to_visible_text(target), 'reopen');
		button_by_label("dismiss the URL's project notice").click();
		flushSync();
		assert.isNull(app.projects.url_notice);
		assert.isNull(target.querySelector('[role="alert"]'));
	});

	test('offers a project the URL named and the window didn’t open, reopening it through path_open', async () => {
		mount_bar();
		const open = vi.spyOn(app.projects, 'open').mockImplementation(() => {
			const project = app.projects.add(project_info('/w/b/', 'b', 'plain_dir'), {
				activate: false
			});
			return Promise.resolve({
				ok: true,
				value: { project, focus: null, opened: true, rev: 1, refused: [] }
			});
		});
		app.projects.url_notice = {
			message: "~/b isn't open",
			reopen: { path: parse_or_throw(DiskfilePath, '/w/b'), label: '~/b' }
		};
		flushSync();
		button_by_label('reopen ~/b').click();
		await vi.waitFor(() => assert.isNull(app.projects.url_notice));
		assert.deepEqual(
			open.mock.calls.map(([path]) => path),
			['/w/b']
		);
		assert.strictEqual(app.projects.active?.root, '/w/b/', 'switched to it');
		assert.deepEqual(
			app.recent_intents.entries.map((entry) => entry.method),
			['path_open']
		);
	});

	test('a reopen the daemon refuses says so', async () => {
		mount_bar();
		vi.spyOn(app.projects, 'open').mockResolvedValue({
			ok: false,
			error: { code: -32602, message: 'gone' }
		});
		app.projects.url_notice = {
			message: "~/b isn't open",
			reopen: { path: parse_or_throw(DiskfilePath, '/w/b'), label: '~/b' }
		};
		flushSync();
		button_by_label('reopen ~/b').click();
		await vi.waitFor(() =>
			assert.deepEqual(app.projects.url_notice, { message: "can't open ~/b: gone", reopen: null })
		);
	});

	test('the switcher names the active project and lists the open ones to switch', async () => {
		mount_bar();
		assert.include(to_visible_text(bar()), 'no project');
		const a = app.projects.add(project_info('/w/a/', 'a', 'plain_dir'));
		const b = app.projects.add(project_info('/w/b/', 'b', 'plain_dir'));
		app.projects.activate(a.id);
		flushSync();
		const switcher = target.querySelector<HTMLButtonElement>('button[title^="/w/a — "]')!;
		assert.include(to_visible_text(switcher), 'a');
		switcher.click();
		flushSync();
		const items = Array.from(target.querySelectorAll<HTMLButtonElement>('li button'));
		assert.deepEqual(
			items.map((item) => item.getAttribute('aria-pressed')),
			['true', 'false']
		);
		items[1]!.click();
		flushSync();
		await new Promise((resolve) => setTimeout(resolve, 0));
		flushSync();
		assert.strictEqual(app.projects.active_id, b.id);
		assert.strictEqual(target.querySelectorAll('li button').length, 0, 'a pick closes it');
		assert.ok(target.querySelector('button[title^="/w/b — "]'));
	});

	test("polls the active checkout's git status through the real api, and no plain dir's", async () => {
		allow_logged_error(
			'no transport available',
			'the test runs without a transport, so the poll it sends fails'
		);
		const plain = app.projects.add(project_info('/w/plain/', 'plain', 'plain_dir'));
		app.projects.activate(plain.id);
		const actions_before = app.actions.items.size;
		mount_bar();
		await Promise.resolve();
		assert.strictEqual(project_status_sends, 0, 'a plain directory has no repo');

		const checkout = app.projects.add(project_info('/w/repo/', 'repo', 'git_repo'));
		app.projects.activate(checkout.id);
		flushSync();
		for (let i = 0; i < 50 && project_status_sends === 0; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		flushSync();
		assert.strictEqual(project_status_sends, 1, 'one poll, its effect not re-run by the call');
		assert.strictEqual(app.actions.items.size, actions_before, 'polls stay out of the actions log');
		// the failed poll says so
		assert.include(to_visible_text(bar()), '⎇ ?');
	});

	test("polls a registry's focused entry alone, and nothing for a registry focusing none", async () => {
		allow_logged_error(
			'no transport available',
			'the test runs without a transport, so the poll it sends fails'
		);
		const info = project_info('/w/dev/', 'dev', 'registry');
		const app_dir = parse_or_throw(DiskfileDirectoryPath, '/w/dev/app/');
		const entries = [
			{ key: 'app', kind: 'repo' as const, dir: app_dir, state: 'present' as const },
			{
				key: 'site',
				kind: 'repo' as const,
				dir: parse_or_throw(DiskfileDirectoryPath, '/w/dev/site/'),
				state: 'present' as const
			}
		];
		const none = app.projects.add({ ...info, entries, focused: [] });
		app.projects.activate(none.id);
		mount_bar();
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.strictEqual(project_status_sends, 0, 'nothing focused, nothing to show');

		none.focused = [app_dir];
		flushSync();
		for (let i = 0; i < 50 && project_status_sends === 0; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert.deepEqual(project_status_params, [{ root: '/w/dev/', key: 'app' }]);

		// the focus moving to another entry starts that entry's poll
		const site_dir = parse_or_throw(DiskfileDirectoryPath, '/w/dev/site/');
		none.focused = [app_dir, site_dir];
		none.last_focus = site_dir;
		flushSync();
		for (let i = 0; i < 50 && project_status_sends < 2; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert.deepEqual(project_status_params.at(-1), { root: '/w/dev/', key: 'site' });
	});

	test('counts the running jobs, linking to the jobs page through `view_show`', () => {
		mount_bar();
		assert.notInclude(to_visible_text(bar()), 'job');
		const snapshot = {
			kind: 'transcription' as const,
			progress: null,
			input_path: parse_or_throw(DiskfilePath, '/w/a.webm'),
			output_path: null,
			commands: [],
			queued_at: 1000,
			started_at: null,
			ended_at: null,
			error: null,
			stderr: ''
		};
		app.jobs.receive_changed({ ...snapshot, job_id: create_uuid(), status: 'running' });
		flushSync();
		const link = target.querySelector<HTMLAnchorElement>('a[href="/jobs"]')!;
		assert.strictEqual(to_visible_text(link), '1 job');
		app.jobs.receive_changed({ ...snapshot, job_id: create_uuid(), status: 'queued' });
		flushSync();
		assert.strictEqual(to_visible_text(link), '2 jobs');

		// a modified click is the browser's — a new browser tab
		const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
		link.dispatchEvent(modified);
		assert.notOk(modified.defaultPrevented);
		assert.strictEqual(app.recent_intents.entries.length, 0);
		const plain = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
		link.dispatchEvent(plain);
		assert.ok(plain.defaultPrevented);
		assert.deepEqual(
			app.recent_intents.entries.map((entry) => [entry.method, entry.input]),
			[['view_show', { view: 'jobs' }]]
		);
		assert.deepEqual(app.editor.active_group.selected_tab?.address, { kind: 'view', view: 'jobs' });
	});
});

describe("the status bar's connection", () => {
	let mocks: MockWebSocketInstall;
	beforeEach(() => {
		mocks = install_mock_websocket();
	});
	afterEach(() => {
		mocks.restore();
	});

	test('follows the socket, and reconnects one the server closed as superseded', () => {
		mount_bar();
		app.socket.connect('ws://test.fuz.dev');
		flushSync();
		assert.include(to_visible_text(bar()), 'connecting…');
		mocks.last().fire_open();
		flushSync();
		assert.include(to_visible_text(bar()), 'connected');
		assert.isNull(target.querySelector('button[title^="This account"]'));

		mocks.last().fire_close(WS_CLOSE_CONNECTION_LIMIT);
		flushSync();
		assert.include(to_visible_text(bar()), 'connection closed');
		const reconnect = target.querySelector<HTMLButtonElement>('button[title^="This account"]')!;
		assert.strictEqual(to_visible_text(reconnect), 'reconnect');
		const before = mocks.instances.length;
		reconnect.click();
		flushSync();
		assert.strictEqual(mocks.instances.length, before + 1, 'a new connection');
		assert.include(to_visible_text(bar()), 'connecting…');
	});
});
