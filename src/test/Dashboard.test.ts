// @vitest-environment jsdom

import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';

import { Frontend } from '#lib/frontend.svelte.ts';
import Dashboard from '#lib/Dashboard.svelte';
import { RAIL_PAGE_VIEW_NAMES, VIEWS } from '#lib/views.ts';
import { create_sidebar_link_onclick } from '#lib/nav.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { ResizeObserverStub } from './diskfile_tree_test_helpers.ts';

/**
 * The frame: the nav's rail showing and hiding the sidebar's views, and the
 * panes' one focus model — a rail click or a link to a sidebar view
 * focuses the sidebar, and a pane hiding with the focus in it gives it back
 * to where it came from.
 */

const { page } = vi.hoisted((): { page: { url: URL; route: { id: string | null } } } => ({
	page: {
		url: new URL('http://localhost/settings'),
		route: { id: '/settings' }
	}
}));
vi.mock('$app/navigation', () => ({
	goto: vi.fn(() => Promise.resolve()),
	onNavigate: vi.fn()
}));
vi.mock('$app/state', () => ({ page }));
// the editor area's empty state, home, ends in the footer, which needs the site's context
vi.mock('#lib/PageFooter.svelte', () => ({ default: () => undefined }));
// the settings tab's body needs the theme's context
vi.mock('#lib/DashboardSettings.svelte', () => ({ default: () => undefined }));

let app: Frontend;
let target: HTMLElement;
let mounted: ReturnType<typeof mount>;
let outside: HTMLButtonElement;

const children = createRawSnippet(() => ({ render: () => '<div class="main-content"></div>' }));

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', ResizeObserverStub);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	// a backend already checked, so the sidebar's views send nothing
	app.capabilities.backend = {
		name: 'backend',
		data: null,
		status: 'success',
		message_id: null,
		error_message: null,
		updated: 1
	};
	page.route.id = '/settings';
	target = document.createElement('div');
	document.body.append(target);
	outside = document.createElement('button');
	document.body.append(outside);
	mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: Dashboard, props: { children } }
	});
	flushSync();
});
afterEach(() => {
	void unmount(mounted);
	target.remove();
	outside.remove();
	app.dispose();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const rail_button = (label: string): HTMLButtonElement => {
	const button = target.querySelector<HTMLButtonElement>(
		`nav[aria-label="nav"] button[aria-label="${label}"]`
	);
	assert.ok(button, `the rail's ${label}`);
	return button;
};

const sidebar = (): HTMLElement | null => target.querySelector('aside[aria-label="sidebar"]');

describe('the main area', () => {
	test('is the editor area on a workbench route, the route rendering beside it', () => {
		const main = target.querySelector('.dashboard-main')!;
		assert.include(main.textContent, 'nice web things for the tired', 'home, the empty area');
		assert.ok(main.querySelector('.main-content'));
		app.intents.tab_open({ tab: { kind: 'view', view: 'jobs' }, permanent: true });
		flushSync();
		assert.notInclude(main.textContent, 'nice web things for the tired');
	});

	test('is the route alone outside the workbench — about, tabs, a page not found', () => {
		for (const id of ['/about', '/tabs', null]) {
			void unmount(mounted);
			page.route.id = id;
			mounted = mount(FrontendContextHarness, {
				target,
				props: { app, component: Dashboard, props: { children } }
			});
			flushSync();
			const main = target.querySelector('.dashboard-main')!;
			assert.ok(main.querySelector('.main-content'), String(id));
			assert.notInclude(main.textContent, 'nice web things for the tired', String(id));
		}
	});

	test("the tab chords act only on the workbench, whose tabs they'd act on", () => {
		const ctrl_q = (): void =>
			void window.dispatchEvent(
				new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, cancelable: true })
			);
		const jobs = { kind: 'view', view: 'jobs' } as const;
		for (const [id, closes] of [
			['/about', false],
			['/settings', true]
		] as const) {
			void unmount(mounted);
			page.route.id = id;
			mounted = mount(FrontendContextHarness, {
				target,
				props: { app, component: Dashboard, props: { children } }
			});
			flushSync();
			app.intents.tab_open({ tab: jobs, permanent: true });
			ctrl_q();
			assert.strictEqual(!app.editor.active_group.get(jobs), closes, id);
		}
	});
});

describe('the rail', () => {
	test("shows the sidebar's views, a click on the shown one hiding it", () => {
		const explorer = rail_button('explorer');
		const chats = rail_button('chats');
		assert.ok(sidebar(), 'the sidebar starts shown');
		assert.strictEqual(explorer.getAttribute('aria-pressed'), 'true');
		assert.strictEqual(chats.getAttribute('aria-pressed'), 'false');

		chats.click();
		flushSync();
		assert.strictEqual(app.workspace.sidebar_view, 'chats');
		assert.strictEqual(chats.getAttribute('aria-pressed'), 'true');
		assert.strictEqual(explorer.getAttribute('aria-pressed'), 'false');

		chats.click();
		flushSync();
		assert.isNull(sidebar(), 'hidden');
		assert.strictEqual(chats.getAttribute('aria-pressed'), 'false');
		assert.deepEqual(
			app.recent_intents.entries.map((entry) => [entry.method, entry.input]),
			[
				['sidebar_toggle', { view: 'chats' }],
				['sidebar_toggle', { view: 'chats' }]
			]
		);
	});

	test('a click that shows a view focuses the sidebar', () => {
		app.intents.sidebar_toggle({ show: false });
		flushSync();
		const chats = rail_button('chats');
		chats.focus();
		chats.click();
		flushSync();
		assert.strictEqual(document.activeElement, sidebar());

		// hiding it from the rail gives the focus back to the rail's button
		chats.click();
		flushSync();
		assert.strictEqual(document.activeElement, chats);
	});

	test('a link that shows a view focuses the sidebar, though the link unmounts', () => {
		// the explorer's "open a project", with none open: the projects view replaces it
		app.zzz_dir = '/w/';
		flushSync();
		const link = Array.from(sidebar()!.querySelectorAll('a')).find(
			(a) => a.textContent.trim() === 'open a project'
		);
		assert.ok(link);
		link.focus();
		link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
		flushSync();
		assert.strictEqual(app.workspace.sidebar_view, 'projects');
		assert.isFalse(link.isConnected, 'the link left with its view');
		assert.strictEqual(document.activeElement, sidebar());
		assert.isFalse(app.ui.pending_sidebar_focus, 'taken');
	});

	test('a link outside that shows a hidden sidebar focuses it as it mounts', () => {
		app.intents.sidebar_toggle({ show: false });
		flushSync();
		outside.focus();
		create_sidebar_link_onclick(
			app,
			'chats'
		)(new MouseEvent('click', { cancelable: true, button: 0 }));
		flushSync();
		assert.strictEqual(document.activeElement, sidebar());

		// hiding it gives the focus back to where the link was clicked from
		app.intents.sidebar_toggle({ show: false });
		flushSync();
		assert.strictEqual(document.activeElement, outside);
	});

	test('its settings link shows the settings tab, though the URL names it already', () => {
		const link = target.querySelector<HTMLAnchorElement>(
			'nav[aria-label="nav"] a[aria-label="settings"]'
		);
		assert.ok(link);
		link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
		flushSync();
		assert.deepEqual(app.editor.active_group.selected_tab?.address, {
			kind: 'view',
			view: 'settings'
		});
	});

	test('its foot lists the other pages above settings, each opening its tab', () => {
		const links = Array.from(
			target.querySelectorAll<HTMLAnchorElement>('nav[aria-label="nav"] a[aria-label]')
		).map((link) => link.getAttribute('aria-label'));
		assert.deepEqual(links.slice(-RAIL_PAGE_VIEW_NAMES.length - 1), [
			...RAIL_PAGE_VIEW_NAMES.map((view) => VIEWS[view].label),
			'settings'
		]);
		assert.notInclude(links, 'projects', "projects is the sidebar's");
		const jobs = target.querySelector<HTMLAnchorElement>(
			'nav[aria-label="nav"] a[aria-label="jobs"]'
		);
		assert.ok(jobs);
		jobs.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
		flushSync();
		assert.deepEqual(app.editor.active_group.selected_tab?.address, { kind: 'view', view: 'jobs' });
	});

	test('its projects button shows the projects view in the sidebar', () => {
		rail_button('projects').click();
		flushSync();
		assert.strictEqual(app.workspace.sidebar_view, 'projects');
		assert.include(sidebar()?.textContent, 'no projects open');
	});
});

describe('the panes’ focus', () => {
	test('showing a pane by its intent leaves the focus where it is', () => {
		app.intents.sidebar_toggle({ show: false });
		flushSync();
		outside.focus();
		app.intents.sidebar_toggle({ show: true });
		app.intents.auxbar_toggle({ show: true });
		flushSync();
		assert.strictEqual(document.activeElement, outside);
	});

	test('the sidebar hiding with the focus in it gives the focus back', () => {
		outside.focus();
		sidebar()!.focus();
		app.intents.sidebar_toggle({ show: false });
		flushSync();
		assert.strictEqual(document.activeElement, outside);
	});

	test('focus moving within a pane keeps where it came from', () => {
		app.intents.sidebar_toggle({ view: 'chats', show: true });
		flushSync();
		outside.focus();
		sidebar()!.focus();
		const new_chat = Array.from(sidebar()!.querySelectorAll('button')).find((button) =>
			button.textContent.includes('new chat')
		);
		assert.ok(new_chat);
		new_chat.focus();
		app.intents.sidebar_toggle({ show: false });
		flushSync();
		assert.strictEqual(document.activeElement, outside);
	});

	test('the auxbar hiding with the focus in it gives the focus back', () => {
		app.intents.auxbar_toggle({ show: true });
		flushSync();
		outside.focus();
		target.querySelector<HTMLElement>('aside[aria-label="auxbar"]')!.focus();
		app.intents.auxbar_toggle({ show: false });
		flushSync();
		assert.strictEqual(document.activeElement, outside);
	});

	test('a pane hiding with the focus elsewhere leaves it', () => {
		app.intents.auxbar_toggle({ show: true });
		flushSync();
		target.querySelector<HTMLElement>('aside[aria-label="auxbar"]')!.focus();
		outside.focus();
		app.intents.auxbar_toggle({ show: false });
		app.intents.sidebar_toggle({ show: false });
		flushSync();
		assert.strictEqual(document.activeElement, outside);
	});
});
