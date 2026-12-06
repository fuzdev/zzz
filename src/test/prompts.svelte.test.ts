// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { test, describe, beforeEach, assert } from 'vitest';

import { Frontend } from '#lib/frontend.svelte.ts';
import { Part } from '#lib/part.svelte.ts';
import { DiskfilePath } from '#lib/diskfile_types.ts';

import { monkeypatch_zzz_for_tests } from './test_helpers.ts';

let app: Frontend;

beforeEach(() => {
	app = monkeypatch_zzz_for_tests(new Frontend());
});

describe('the selected prompt', () => {
	test('is the focused tab’s, and none while another is focused', () => {
		const prompt = app.prompts.add();
		assert.strictEqual(app.prompts.selected_id, null, 'adding a prompt opens no tab');
		app.prompts.show(prompt.id);
		assert.strictEqual(app.prompts.selected, prompt);
		app.intents.tab_open({ tab: { kind: 'view', view: 'prompts' }, permanent: true });
		assert.strictEqual(app.prompts.selected_id, null, 'the prompts tab is no prompt’s');
	});

	test('`remove` and `remove_many` close the removed prompts’ tabs, and only theirs', () => {
		const prompt = app.prompts.add();
		const other = app.prompts.add();
		app.prompts.show(prompt.id, true);
		app.prompts.show(other.id, true);

		app.prompts.remove_many([other.id]);
		assert.strictEqual(app.prompts.selected_id, prompt.id);
		assert.strictEqual(app.editor.active_group.ordered_tabs.length, 1);

		app.prompts.remove(prompt);
		assert.strictEqual(app.prompts.selected_id, null);
		assert.strictEqual(app.editor.active_group.ordered_tabs.length, 0);
		assert.ok(!app.prompts.items.has(prompt.id));
	});
});

describe('Prompts.filter_by_diskfile_path', () => {
	test('matches prompts by the path of their own diskfile parts', () => {
		const path = parse_or_throw(DiskfilePath, '/test/notes.txt');
		const with_file = app.prompts.add();
		with_file.add_part(Part.create(app, { type: 'diskfile', path }));
		const with_text = app.prompts.add();
		with_text.add_part(Part.create(app, { type: 'text', content: '/test/notes.txt' }));
		const with_other_file = app.prompts.add();
		with_other_file.add_part(
			Part.create(app, { type: 'diskfile', path: parse_or_throw(DiskfilePath, '/test/other.txt') })
		);

		assert.deepEqual(app.prompts.filter_by_diskfile_path(path), [with_file]);
	});
});
