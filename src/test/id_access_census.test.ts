import { test } from 'vitest';
import { assert_rpc_surface_id_access_census } from '@fuzdev/fuz_app/testing/cross_backend/id_access_census.ts';
import { create_rust_spine_consumer_rpc_endpoints } from '@fuzdev/fuz_app/testing/cross_backend/rust_spine_consumer_surface.ts';

import { all_action_specs } from '#lib/action_specs.ts';
import {
	ZZZ_ID_ACCESS_EXEMPTIONS,
	ZZZ_ID_ACCESS_OVERRIDES
} from './cross_backend/zzz_id_access_tables.ts';

// zzz's declared RPC surface, as the cross call's census reads it — it runs in
// `gro check`, with no backend
test('every id field zzz’s RPC surface takes declares its access', () => {
	assert_rpc_surface_id_access_census({
		rpc_endpoints: create_rust_spine_consumer_rpc_endpoints({
			domain_action_specs: all_action_specs
		}),
		// zzz's cookie name is per-port; the resolved specs don't depend on it
		session_cookie_name: '__Host-zzz_session',
		exemptions: ZZZ_ID_ACCESS_EXEMPTIONS,
		overrides: ZZZ_ID_ACCESS_OVERRIDES
	});
});
