import { describe, test, assert } from 'vitest';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { ViewName } from '#lib/action_specs.ts';
import {
	LISTED_VIEW_NAMES,
	VIEW_NAMES,
	to_chats_url,
	to_prompts_url,
	to_view_url
} from '#lib/views.ts';

describe('VIEWS', () => {
	test('names every view once', () => {
		assert.deepEqual([...VIEW_NAMES].sort(), [...ViewName.def].sort());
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

describe('to_chats_url and to_prompts_url', () => {
	test('link to the selected item, or the base route', () => {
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
