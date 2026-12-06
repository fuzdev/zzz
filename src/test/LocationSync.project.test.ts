// @vitest-environment jsdom

/** The URL's `?project=` and the window's project kept one (`LocationSync`). */

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { goto } from '$app/navigation';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';
import LocationSync from '#lib/LocationSync.svelte';
import { to_project_url, to_project_url_param } from '#lib/project_url.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { fake_back, fake_goto, fake_history, reset_fake_history } from './fake_app_state.svelte.ts';
import { stub_terminal_api } from './terminal_test_helpers.ts';

vi.mock('$app/navigation', async () => {
	const { fake_goto } = await import('./fake_app_state.svelte.ts');
	// a turn later, as the kit's land after resolving the URL
	return {
		goto: vi.fn(async (url: string | URL, options?: { replace?: boolean }) => {
			await Promise.resolve();
			await fake_goto(url, options);
		})
	};
});
vi.mock('$app/state', async () => {
	const { fake_page, fake_navigating } = await import('./fake_app_state.svelte.ts');
	return { page: fake_page, navigating: fake_navigating };
});

const dir = (path: string): DiskfileDirectoryPath => parse_or_throw(DiskfileDirectoryPath, path);

const HOME = dir('/home/me/');
const A = dir('/home/me/a/');
const B = dir('/home/me/b/');
const C = dir('/home/me/c/');

const info = (root: DiskfileDirectoryPath): ProjectInfoJson => ({
	root,
	name: root,
	opened_at: '2026-12-05T00:00:00.000Z',
	kind: 'plain_dir',
	registry_path: null,
	fallback: null,
	entries: [],
	focused: [root],
	ignored: {},
	rev: 1
});

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount> | null;

const settle = async (): Promise<void> => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
	flushSync();
};

const mount_at = async (href: string): Promise<void> => {
	reset_fake_history(href);
	mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: LocationSync, props: {} }
	});
	await settle();
};

/** The hrefs' `?project=` values, oldest first, and the current one's index. */
const history = (): { params: Array<string | null>; index: number } => {
	const { hrefs, index } = fake_history();
	return { params: hrefs.map((href) => new URL(href).searchParams.get('project')), index };
};

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.home_dir = HOME;
	app.session_status = 'success';
	vi.mocked(goto).mockClear();
	target = document.createElement('div');
	document.body.append(target);
	mounted = null;
});
afterEach(() => {
	if (mounted) void unmount(mounted);
	target.remove();
	app.dispose();
	vi.restoreAllMocks();
});

describe('the ?project= param', () => {
	test('is the root, ~-relative under the home, without its trailing slash', () => {
		assert.strictEqual(to_project_url_param(A, HOME), '~/a');
		assert.strictEqual(to_project_url_param(dir('/srv/x/'), HOME), '/srv/x');
		assert.strictEqual(to_project_url_param(A, null), '/home/me/a');
	});

	test('reads as written in the address bar, the other params kept', () => {
		const url = new URL('http://localhost/files?open=%7E%2Fx&project=old&b=1');
		assert.strictEqual(
			to_project_url(url, '~/dev/my zzz&co').href,
			'http://localhost/files?open=%7E%2Fx&b=1&project=~/dev/my%20zzz%26co'
		);
		assert.strictEqual(to_project_url(url, null).href, 'http://localhost/files?open=%7E%2Fx&b=1');
		assert.strictEqual(
			to_project_url(new URL('http://localhost/files?project=x'), null).href,
			'http://localhost/files'
		);
		assert.strictEqual(
			new URL(to_project_url(url, '~/dev/my zzz&co')).searchParams.get('project'),
			'~/dev/my zzz&co',
			'reads back'
		);
	});

	test('the active project named another way is rewritten in place', async () => {
		app.projects.add(info(A));
		await mount_at('http://localhost/?project=/home/me/a/');
		assert.strictEqual(app.projects.active?.root, A);
		assert.deepEqual(history(), { params: ['~/a'], index: 0 });
		assert.strictEqual(fake_history().hrefs[0], 'http://localhost/?project=~/a');
	});

	test('another open project named another way is switched to, its param rewritten in place', async () => {
		app.projects.add(info(A));
		app.projects.add(info(B));
		await mount_at('http://localhost/?project=/home/me/b/');
		assert.strictEqual(app.projects.active?.root, B);
		assert.deepEqual(history(), { params: ['~/b'], index: 0 });
		assert.strictEqual(vi.mocked(goto).mock.calls.length, 1, 'written once');
	});

	test('a gesture’s switch the URL overtook never makes a later switch an entry', async () => {
		app.projects.add(info(A));
		app.projects.add(info(B));
		app.projects.add(info(C));
		await mount_at('http://localhost/?project=~/a');
		// the URL names the gesture's own target, so applying it switches nothing more
		app.projects.activate_root(B, { navigation: true });
		void fake_goto('http://localhost/?project=~/b');
		await settle();
		assert.strictEqual(app.projects.active?.root, B);
		const { hrefs } = fake_history();
		app.projects.remove(app.projects.get_by_root(B)!.id);
		await settle();
		assert.strictEqual(fake_history().hrefs.length, hrefs.length, 'the close rewrote in place');
	});

	test('a gesture while the load’s project opens leaves no mark for the load’s own switch', async () => {
		app.projects.add(info(A));
		app.projects.add(info(B));
		let finish!: () => void;
		vi.spyOn(app.projects, 'open').mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = () => {
						const project = app.projects.add(info(C), { activate: false });
						resolve({
							ok: true,
							value: { project, focus: null, opened: true, rev: 1, refused: [] }
						});
					};
				})
		);
		await mount_at('http://localhost/?project=~/c');
		// nothing is written while the load's param is unsettled, so the click's mark isn't taken
		app.intents.project_activate({ root: B });
		await settle();
		finish();
		await settle();
		assert.strictEqual(app.projects.active?.root, C);
		assert.deepEqual(history(), { params: ['~/c'], index: 0 }, 'in place');
	});

	test('the load’s param settles once applied — a project opened for it', async () => {
		app.projects.add(info(A));
		let finish!: () => void;
		vi.spyOn(app.projects, 'open').mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = () => {
						const project = app.projects.add(info(C), { activate: false });
						resolve({
							ok: true,
							value: { project, focus: null, opened: true, rev: 1, refused: [] }
						});
					};
				})
		);
		await mount_at('http://localhost/?project=~/c');
		assert.isFalse(app.projects.url_project_settled, 'the open in flight');
		finish();
		await settle();
		assert.strictEqual(app.projects.active?.root, C);
		assert.isTrue(app.projects.url_project_settled);
	});

	test('with no param, or one naming the active project, the load settles at once', async () => {
		app.projects.add(info(A));
		await mount_at('http://localhost/');
		assert.isTrue(app.projects.url_project_settled);
	});

	test('a load without it writes the active project’s in place', async () => {
		app.projects.add(info(A));
		await mount_at('http://localhost/');
		assert.deepEqual(history(), { params: ['~/a'], index: 0 });
		assert.strictEqual(new URL(fake_history().hrefs[0]!).pathname, '/', 'the location kept');
	});

	test('waits for the session', async () => {
		app.session_status = 'pending';
		app.projects.add(info(A));
		await mount_at('http://localhost/');
		assert.deepEqual(history().params, [null]);
		app.session_status = 'success';
		await settle();
		assert.deepEqual(history().params, ['~/a']);
	});

	test('a load naming an open project activates it, writing nothing', async () => {
		app.projects.add(info(A));
		app.projects.add(info(B));
		await mount_at('http://localhost/?project=~/b');
		assert.strictEqual(app.projects.active?.root, B);
		assert.deepEqual(history(), { params: ['~/b'], index: 0 });
		assert.strictEqual(vi.mocked(goto).mock.calls.length, 0);
	});

	test('switching project is a history entry, and back switches back', async () => {
		app.projects.add(info(A));
		app.projects.add(info(B));
		await mount_at('http://localhost/?project=~/a');
		app.intents.project_activate({ root: B });
		await settle();
		assert.deepEqual(history(), { params: ['~/a', '~/b'], index: 1 });
		fake_back();
		await settle();
		assert.strictEqual(app.projects.active?.root, A);
		assert.deepEqual(history(), { params: ['~/a', '~/b'], index: 0 }, 'nothing written');
	});

	test('a switch with no gesture behind it — the active project closed — rewrites in place', async () => {
		const a = app.projects.add(info(A));
		app.projects.add(info(B));
		await mount_at('http://localhost/?project=~/a');
		app.projects.remove(a.id);
		await settle();
		assert.deepEqual(history(), { params: ['~/b'], index: 0 });
		app.projects.remove(app.projects.get_by_root(B)!.id);
		await settle();
		assert.deepEqual(history(), { params: [null], index: 0 }, 'no project, no param');
	});

	test('showing another project’s terminal switches as a history entry', async () => {
		stub_terminal_api(app);
		app.projects.add(info(A));
		app.projects.add(info(B));
		await mount_at('http://localhost/?project=~/a');
		app.intents.terminal_open({ cwd: '/home/me/b/x' });
		await settle();
		assert.deepEqual(history(), { params: ['~/a', '~/b'], index: 1 });
	});

	test('a link that drops it gets it back in place', async () => {
		app.projects.add(info(A));
		await mount_at('http://localhost/?project=~/a');
		await fake_goto('http://localhost/settings'); // a full navigation, as a link's
		await settle();
		assert.deepEqual(history(), { params: ['~/a', '~/a'], index: 1 });
		assert.strictEqual(new URL(fake_history().hrefs[1]!).pathname, '/settings');
	});

	test('a project not open here is opened, then activated, the param following its root', async () => {
		app.projects.add(info(A));
		const open = vi.spyOn(app.projects, 'open').mockImplementation(() => {
			// the daemon resolves the project above the path
			const project = app.projects.add(info(C), { activate: false });
			return Promise.resolve({
				ok: true,
				value: { project, focus: null, opened: true, rev: 1, refused: [] }
			});
		});
		await mount_at('http://localhost/?project=~/c/deep');
		assert.deepEqual(
			open.mock.calls.map(([path]) => path),
			['/home/me/c/deep']
		);
		assert.strictEqual(app.projects.active?.root, C);
		assert.deepEqual(history(), { params: ['~/c'], index: 0 }, 'rewritten in place');
		assert.isNull(app.projects.url_notice);
	});

	test('back onto a project closed since offers it, opening nothing, and a reopen lands in place', async () => {
		app.projects.add(info(A));
		const b = app.projects.add(info(B));
		const open = vi.spyOn(app.projects, 'open');
		await mount_at('http://localhost/?project=~/a');
		app.intents.project_activate({ root: B });
		await settle();
		app.intents.project_activate({ root: A });
		await settle();
		app.projects.remove(b.id);
		fake_back(); // onto B's entry
		await settle();
		assert.strictEqual(open.mock.calls.length, 0, 'not reopened');
		assert.strictEqual(app.projects.active?.root, A);
		assert.deepEqual(app.projects.url_notice, {
			message: "~/b isn't open",
			reopen: { path: parse_or_throw(DiskfilePath, '/home/me/b'), label: '~/b' }
		});
		assert.deepEqual(history(), { params: ['~/a', '~/b', '~/a'], index: 1 }, 'the entry kept');

		open.mockImplementation(() => {
			const project = app.projects.add(info(B), { activate: false });
			return Promise.resolve({
				ok: true,
				value: { project, focus: null, opened: true, rev: 1, refused: [] }
			});
		});
		const writes = (): number => vi.mocked(goto).mock.calls.length;
		const written = writes();
		const result = await app.intents.path_open({ path: app.projects.url_notice!.reopen!.path });
		assert.ok(result.ok);
		app.projects.url_notice = null; // as the status bar's reopen does on success
		await settle();
		assert.strictEqual(writes(), written, 'no write, not even in place');
		assert.strictEqual(app.projects.active?.root, B);
		assert.deepEqual(history(), { params: ['~/a', '~/b', '~/a'], index: 1 }, 'nothing written');
		assert.isNull(app.projects.url_notice, 'the window moved');
	});

	test('a reopen lands on its entry’s location, its switch no mark for a later write', async () => {
		const JOBS = { kind: 'view', view: 'jobs' } as const;
		const SETTINGS = { kind: 'view', view: 'settings' } as const;
		app.projects.add(info(A));
		const b = app.projects.add(info(B));
		await mount_at('http://localhost/?project=~/a');
		app.intents.project_activate({ root: B });
		await settle();
		app.intents.tab_open({ tab: JOBS, permanent: true });
		await settle();
		app.intents.tab_open({ tab: SETTINGS, permanent: true });
		await settle();
		app.intents.project_activate({ root: A });
		await settle();
		app.projects.remove(b.id);
		fake_back();
		await settle();
		fake_back(); // onto B's jobs entry, its workspace's tab settings
		await settle();
		vi.spyOn(app.projects, 'open').mockImplementation(() => {
			const project = app.projects.add(info(B), { activate: false });
			return Promise.resolve({
				ok: true,
				value: { project, focus: null, opened: true, rev: 1, refused: [] }
			});
		});
		const result = await app.intents.path_open({ path: app.projects.url_notice!.reopen!.path });
		assert.ok(result.ok);
		app.projects.url_notice = null; // as the status bar's reopen does on success
		await settle();
		assert.strictEqual(app.projects.active?.root, B);
		assert.deepEqual(app.editor.active_group.selected_tab?.address, JOBS, 'the entry’s location');
		const { hrefs, index } = fake_history();
		app.intents.tab_close({ tab: JOBS });
		await settle();
		const replaced = hrefs.slice();
		replaced[index] = 'http://localhost/settings?project=~/b';
		assert.deepEqual(fake_history(), { hrefs: replaced, index }, 'a close rewrites in place');
	});

	test('an offer dismissed rewrites its entry in place to the window’s project', async () => {
		app.projects.add(info(A));
		const b = app.projects.add(info(B));
		await mount_at('http://localhost/?project=~/a');
		app.intents.project_activate({ root: B });
		await settle();
		app.intents.project_activate({ root: A });
		await settle();
		app.projects.remove(b.id);
		fake_back();
		await settle();
		assert.deepEqual(history(), { params: ['~/a', '~/b', '~/a'], index: 1 });
		app.projects.url_notice = null; // the dismiss
		await settle();
		assert.deepEqual(history(), { params: ['~/a', '~/a', '~/a'], index: 1 });
	});

	test('a notice lasts until the window’s project moves', async () => {
		app.projects.add(info(A));
		app.projects.add(info(B));
		vi.spyOn(app.projects, 'open').mockResolvedValue({
			ok: false,
			error: { code: -32602, message: 'not a directory' }
		});
		await mount_at('http://localhost/?project=~/nope');
		assert.isNotNull(app.projects.url_notice, 'kept through its own rewrite');
		app.intents.project_activate({ root: B });
		await settle();
		assert.isNull(app.projects.url_notice);
	});

	test('a reconnect’s session is no load: back onto a closed project still offers', async () => {
		app.projects.add(info(A));
		const b = app.projects.add(info(B));
		const open = vi.spyOn(app.projects, 'open');
		await mount_at('http://localhost/?project=~/b');
		app.intents.project_activate({ root: A });
		await settle();
		app.projects.remove(b.id);
		app.session_status = 'pending';
		await settle();
		fake_back();
		await settle();
		app.session_status = 'success';
		await settle();
		assert.strictEqual(open.mock.calls.length, 0);
		assert.strictEqual(app.projects.url_notice?.reopen?.label, '~/b');
	});

	test('a refused open is said, the window keeping its project', async () => {
		app.projects.add(info(A));
		vi.spyOn(app.projects, 'open').mockResolvedValue({
			ok: false,
			error: { code: -32602, message: 'not a directory' }
		});
		await mount_at('http://localhost/?project=~/nope');
		assert.strictEqual(app.projects.active?.root, A);
		assert.strictEqual(
			app.projects.url_notice?.message,
			"can't open the project in the URL, ~/nope: not a directory"
		);
		assert.isNull(app.projects.url_notice?.reopen);
		assert.deepEqual(history(), { params: ['~/a'], index: 0 });
		assert.isTrue(app.projects.url_project_settled, 'settled by the refusal');
	});

	test('a param that doesn’t parse is refused without an open', async () => {
		app.projects.add(info(A));
		const open = vi.spyOn(app.projects, 'open');
		await mount_at('http://localhost/?project=~other/x');
		assert.strictEqual(open.mock.calls.length, 0);
		assert.include(app.projects.url_notice?.message, 'only your own "~" is expanded');
		assert.deepEqual(history().params, ['~/a']);
	});

	test('an open landing after the URL moved on is not applied', async () => {
		app.projects.add(info(A));
		app.projects.add(info(B));
		let resolve_open: ((value: unknown) => void) | undefined;
		vi.spyOn(app.projects, 'open').mockImplementation(
			() => new Promise((resolve) => (resolve_open = resolve)) as never
		);
		await mount_at('http://localhost/?project=~/c');
		await fake_goto('http://localhost/?project=~/b');
		await settle();
		assert.strictEqual(app.projects.active?.root, B);
		const project = app.projects.add(info(C), { activate: false });
		resolve_open!({ ok: true, value: { project, focus: null, opened: true, rev: 1, refused: [] } });
		await settle();
		assert.strictEqual(app.projects.active?.root, B, 'the later param wins');
	});
});
