import { describe, test, assert } from 'vitest';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { EditorViewName, SidebarViewName, ViewName } from '#lib/action_specs.ts';
import {
	EXPERIMENTAL_VIEW_NAMES,
	LISTED_VIEW_NAMES,
	MAIN_MENU_VIEW_NAMES,
	VIEWS,
	VIEW_NAMES,
	to_chats_url,
	to_prompts_url,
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

describe('to_chats_url and to_prompts_url', () => {
	test('link to a chat or prompt by id, or the base route', () => {
		const id = create_uuid();
		assert.ok(to_chats_url(id).endsWith(`/chats/${id}`));
		assert.ok(to_chats_url(null).endsWith('/chats'));
		assert.ok(to_prompts_url(id).endsWith(`/prompts/${id}`));
		assert.ok(to_prompts_url(null).endsWith('/prompts'));
	});
});

describe('to_view_url', () => {
	test('goes home at the root, to a chat or prompt by id, else to the page', () => {
		const id = create_uuid();
		assert.ok(to_view_url('home').endsWith('/'));
		assert.ok(to_view_url('chats', id).endsWith(`/chats/${id}`));
		assert.ok(to_view_url('prompts', id).endsWith(`/prompts/${id}`));
		assert.ok(to_view_url('settings', id).endsWith('/settings'));
	});
});
