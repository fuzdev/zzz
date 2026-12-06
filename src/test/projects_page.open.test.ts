// @vitest-environment jsdom

/**
 * A load's `?open=` param (`LocationSync`, what `zzz <path>` lands the
 * browser on), and the projects page's open form, which says where an open
 * landed (`Projects.open_notice`).
 */

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { goto } from '$app/navigation';

import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfileDirectoryPath } from '#lib/diskfile_types.ts';
import ProjectsPage from '#lib/DashboardProjects.svelte';
import LocationSync from '#lib/LocationSync.svelte';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { fake_history, fake_navigating, reset_fake_history } from './fake_app_state.svelte.ts';

vi.mock('$app/navigation', async () => {
	const { fake_goto } = await import('./fake_app_state.svelte.ts');
	return { goto: vi.fn(fake_goto) };
});
vi.mock('$app/state', async () => {
	const { fake_page, fake_navigating } = await import('./fake_app_state.svelte.ts');
	return { page: fake_page, navigating: fake_navigating };
});
vi.mock('#lib/PageFooter.svelte', () => ({ default: () => undefined }));

const HOME = parse_or_throw(DiskfileDirectoryPath, '/home/me/');

let app: Frontend;
let opened: Array<string>;
let indexed: Set<string>;
let selected: Array<[string, boolean]>;
let target: HTMLElement;
let mounted: Array<ReturnType<typeof mount>>;

const mount_at = (search: string): void => {
	reset_fake_history(`http://localhost/projects${search}`);
	// the window's URL sync, and the page a projects tab shows
	for (const component of [LocationSync, ProjectsPage]) {
		mounted.push(mount(FrontendContextHarness, { target, props: { app, component, props: {} } }));
	}
	flushSync();
};

const tick = async (): Promise<void> => {
	// an open settles a few turns after its reply: the intent, then the navigation check
	for (let i = 0; i < 20; i++) await Promise.resolve();
	flushSync();
};

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
	app.home_dir = HOME;
	app.session_status = 'success';
	opened = [];
	indexed = new Set();
	selected = [];
	vi.spyOn(app.projects, 'open').mockImplementation((path) => {
		opened.push(path);
		return Promise.resolve({ ok: true, value: { project: null } } as never);
	});
	vi.spyOn(app.diskfiles, 'open_path').mockImplementation((path, options) => {
		if (!indexed.has(path)) return false;
		selected.push([path, options?.open_not_preview ?? false]);
		return true;
	});
	vi.mocked(goto).mockClear();
	target = document.createElement('div');
	document.body.append(target);
	mounted = [];
});
afterEach(() => {
	for (const m of mounted) void unmount(m);
	target.remove();
	app.dispose();
	vi.restoreAllMocks();
});

const gone_to = (): Array<string> => vi.mocked(goto).mock.calls.map(([url]) => String(url));

/** The history's paths, the current one's index — a load's `?open=` entry is replaced. */
const paths = (): { paths: Array<string>; index: number } => {
	const { hrefs, index } = fake_history();
	return { paths: hrefs.map((href) => new URL(href).pathname + new URL(href).search), index };
};

/** The active group's tabs, by address. */
const tabs = (): Array<unknown> => app.editor.active_group.ordered_tabs.map((t) => t.address);

const PROJECTS_TAB = { kind: 'view', view: 'projects' };

describe('?open= on the projects route', () => {
	test('a file the open indexed opens in a tab, the param stripped, no projects tab', async () => {
		indexed.add('/home/me/dev/zzz/README.md');
		mount_at('?open=%2Fhome%2Fme%2Fdev%2Fzzz%2FREADME.md');
		await tick();
		assert.deepEqual(opened, ['/home/me/dev/zzz/README.md']);
		assert.deepEqual(selected, [['/home/me/dev/zzz/README.md', true]]);
		assert.deepEqual(paths(), { paths: ['/'], index: 0 }, 'the param stripped in place');
		assert.deepEqual(tabs(), []);
	});

	test('a directory, or a file the index skips, shows the projects tab', async () => {
		mount_at('?open=%2Fhome%2Fme%2Fdev%2Fzzz%2F');
		await tick();
		assert.deepEqual(opened, ['/home/me/dev/zzz/']);
		assert.deepEqual(selected, []);
		assert.deepEqual(tabs(), [PROJECTS_TAB]);
		assert.deepEqual(paths(), { paths: ['/projects'], index: 0 }, 'the param stripped in place');
	});

	test('an open landing mid-navigation, ending before it, still replaces the entry', async () => {
		let resolve_open!: () => void;
		vi.mocked(app.projects.open).mockImplementation(
			() =>
				new Promise((resolve) => {
					resolve_open = () => resolve({ ok: true, value: { project: null } } as never);
				})
		);
		mount_at('?open=%2Fhome%2Fme%2Fdev%2Fzzz%2F');
		await tick();
		assert.deepEqual(paths(), { paths: ['/'], index: 0 });
		fake_navigating.type = 'link';
		resolve_open();
		await tick();
		assert.deepEqual(tabs(), [PROJECTS_TAB]);
		fake_navigating.type = null;
		await tick();
		assert.deepEqual(paths(), { paths: ['/projects'], index: 0 }, 'in place');
	});

	test('~ expands to the daemon home, once the session has loaded', async () => {
		app.session_status = 'pending';
		app.home_dir = null;
		mount_at('?open=~%2Fdev%2Fzzz%2F');
		await tick();
		assert.deepEqual(opened, [], 'waits for the session');
		assert.notInclude(target.textContent, "can't open", 'waiting, not refusing');
		app.home_dir = HOME;
		app.session_status = 'success';
		flushSync();
		await tick();
		assert.deepEqual(opened, ['/home/me/dev/zzz/']);
	});

	test("another user's ~ is refused, saying why", async () => {
		mount_at('?open=~other%2Fdev');
		await tick();
		assert.deepEqual(opened, []);
		assert.include(target.textContent, 'only your own "~" is expanded');
		assert.deepEqual(tabs(), [PROJECTS_TAB], 'the projects tab says why');
	});

	test('the open form opens a file in a tab too, as the param does', async () => {
		indexed.add('/home/me/dev/zzz/README.md');
		mount_at('');
		const input = target.querySelector('input')!;
		input.value = '~/dev/zzz/README.md';
		input.dispatchEvent(new Event('input'));
		flushSync();
		target.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
		await tick();
		assert.deepEqual(opened, ['/home/me/dev/zzz/README.md']);
		assert.deepEqual(selected, [['/home/me/dev/zzz/README.md', true]]);
		assert.deepEqual(gone_to(), []);
	});

	test('the open form leaves a directory on the projects page, the input cleared', async () => {
		mount_at('');
		const input = target.querySelector('input')!;
		input.value = '~/dev/zzz/';
		input.dispatchEvent(new Event('input'));
		flushSync();
		target.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
		await tick();
		assert.deepEqual(opened, ['/home/me/dev/zzz/']);
		assert.deepEqual(selected, []);
		assert.deepEqual(gone_to(), []);
		assert.strictEqual(target.querySelector('input')!.value, '');
	});
});
