import { describe, test, assert } from 'vitest';

import { EditorViewName, SidebarViewName, ViewName } from '#lib/action_specs.ts';
import {
	EXPERIMENTAL_VIEW_NAMES,
	LISTED_VIEW_NAMES,
	MAIN_MENU_VIEW_NAMES,
	VIEWS,
	VIEW_NAMES,
	to_view_url
} from '#lib/views.ts';

describe('VIEWS', () => {
	test('names every view once', () => {
		assert.deepEqual([...VIEW_NAMES].sort(), [...ViewName.def].sort());
	});

	test('the editor views are the editor-home ones but about and tabs, outside the workbench', () => {
		const expected = VIEW_NAMES.filter(
			(view) => VIEWS[view].home === 'editor' && view !== 'about' && view !== 'tabs'
		);
		assert.deepEqual([...EditorViewName.def].sort(), [...expected].sort());
	});

	test("lists every view but the experimental ones, in the palette's order", () => {
		assert.deepEqual(LISTED_VIEW_NAMES, [
			'home',
			'chats',
			'prompts',
			'files',
			'projects',
			'recordings',
			'jobs',
			'models',
			'providers',
			'capabilities',
			'actions',
			'settings',
			'about'
		]);
	});
});

describe('the views the frame lists', () => {
	test("the sidebar's views are the ones whose home is the sidebar", () => {
		assert.deepEqual(
			VIEW_NAMES.filter((view) => VIEWS[view].home === 'sidebar').sort(),
			[...SidebarViewName.def].sort()
		);
	});

	test("the experimental ones are futuremode's", () => {
		assert.deepEqual(EXPERIMENTAL_VIEW_NAMES, ['tabs']);
	});

	test("the main menu lists the rest the rail doesn't show", () => {
		assert.deepEqual(MAIN_MENU_VIEW_NAMES, [
			'prompts',
			'projects',
			'recordings',
			'jobs',
			'models',
			'providers',
			'capabilities',
			'actions',
			'about'
		]);
	});
});

describe('to_view_url', () => {
	test('goes home at the root, else to the page', () => {
		assert.ok(to_view_url('home').endsWith('/'));
		assert.ok(to_view_url('prompts').endsWith('/prompts'));
		assert.ok(to_view_url('settings').endsWith('/settings'));
	});
});
