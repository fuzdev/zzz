import { test, assert } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';

import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { DiskfilePath } from '#lib/diskfile_types.ts';
import { tab_address_equals, to_file_tab_address, to_tab_key } from '#lib/tab_address.ts';

const A = parse_or_throw(DiskfilePath, '/w/a.md');
const B = parse_or_throw(DiskfilePath, '/w/b.md');

test('`to_tab_key` is equal for equal addresses and distinct for different ones', () => {
	assert.strictEqual(to_tab_key(to_file_tab_address(A)), to_tab_key({ kind: 'file', path: A }));
	assert.notStrictEqual(to_tab_key(to_file_tab_address(A)), to_tab_key(to_file_tab_address(B)));
});

test('`to_tab_key` is distinct across kinds', () => {
	const id = create_uuid();
	const keys = [
		to_tab_key({ kind: 'file', path: A }),
		to_tab_key({ kind: 'chat', id }),
		to_tab_key({ kind: 'terminal', id }),
		to_tab_key({ kind: 'view', view: 'settings' })
	] as Array<string>;
	assert.strictEqual(new Set(keys).size, keys.length);
});

test('`tab_address_equals` follows the key', () => {
	assert.isTrue(tab_address_equals(to_file_tab_address(A), to_file_tab_address(A)));
	assert.isFalse(tab_address_equals(to_file_tab_address(A), to_file_tab_address(B)));
});
