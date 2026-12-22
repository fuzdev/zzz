// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach } from 'vitest';

import PartSummary from '#lib/PartSummary.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePart } from '#lib/part.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';

import { install_fake_disk, type FakeDisk } from './diskfile_test_helpers.ts';
import { mount_in_app } from './mount_test_helpers.ts';

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const PATH_A = parse_or_throw(DiskfilePath, '/w/a.txt');

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	app = new Frontend();
	disk = install_fake_disk(app, SOURCE_DIR);
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('PartSummary', () => {
	test("only the name and preview truncate, so a file part's draft label always shows", async () => {
		const a = await disk.load(PATH_A, 'v1');
		const part = new DiskfilePart({ app, json: { path: PATH_A } });
		app.diskfiles.get_editor_state(a).current_content = 'draft';
		const { target } = mount_in_app(app, cleanups, PartSummary, { part });
		const label = Array.from(target.querySelectorAll('small')).find(
			(el) => el.textContent.trim() === '(unsaved draft)'
		);
		assert.ok(label, 'shows the label');
		assert.isNull(label.closest('.ellipsis'), 'outside the truncation');
		const truncating = Array.from(target.querySelectorAll('.ellipsis')).map((el) =>
			el.textContent.trim()
		);
		assert.deepEqual(truncating, [part.name, part.content_preview]);
	});
});
