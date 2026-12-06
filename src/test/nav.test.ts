import { describe, test, assert } from 'vitest';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { parse_url_param_uuid } from '#lib/nav.ts';

describe('parse_url_param_uuid', () => {
	test('returns a valid uuid', () => {
		const id = create_uuid();
		assert.strictEqual(parse_url_param_uuid(id), id);
	});

	test('returns null for a missing or invalid value', () => {
		assert.isNull(parse_url_param_uuid(undefined));
		assert.isNull(parse_url_param_uuid(null));
		assert.isNull(parse_url_param_uuid(''));
		assert.isNull(parse_url_param_uuid('not-a-uuid'));
		assert.isNull(parse_url_param_uuid(42));
	});
});
