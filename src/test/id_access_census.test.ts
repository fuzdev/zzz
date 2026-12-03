import { test } from 'vitest';
import { assert_id_access_census } from '@fuzdev/fuz_app/testing/cross_backend/id_access_census.ts';
import { create_rust_spine_consumer_rpc_endpoints } from '@fuzdev/fuz_app/testing/cross_backend/rust_spine_consumer_surface.ts';
import { resolve_rpc_endpoints_for_setup } from '@fuzdev/fuz_app/testing/rpc_helpers.ts';

import { all_action_specs } from '#lib/action_specs.ts';
import {
	ZZZ_ID_ACCESS_EXEMPTIONS,
	ZZZ_ID_ACCESS_OVERRIDES
} from './cross_backend/zzz_id_access_tables.ts';

// zzz's cookie name is per-port; the resolved specs don't depend on it
const session_cookie_name = '__Host-zzz_session';

// the request-response specs of zzz's declared RPC surface, each method once,
// as the cross call's census reads them — it runs in `gro check`, with no backend
test('every id field zzz’s RPC surface takes declares its access', () => {
	const rpc_endpoints = create_rust_spine_consumer_rpc_endpoints({
		domain_action_specs: all_action_specs
	});
	const seen: Set<string> = new Set();
	const specs = resolve_rpc_endpoints_for_setup(rpc_endpoints, session_cookie_name)
		.flatMap((endpoint) => endpoint.actions)
		.flatMap(({ spec }) => {
			if (spec.kind !== 'request_response' || seen.has(spec.method)) return [];
			seen.add(spec.method);
			return [spec];
		});
	assert_id_access_census(specs, {
		exemptions: ZZZ_ID_ACCESS_EXEMPTIONS,
		overrides: ZZZ_ID_ACCESS_OVERRIDES
	});
});
