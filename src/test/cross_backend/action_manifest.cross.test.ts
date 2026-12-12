/**
 * Holds the request specs `testing_zzzd` registers to their TS twins: each
 * method's input shape, auth axes, role and credential gates, `side_effects`,
 * and rate-limit class, equal what the TS specs declare, zzz's own and the
 * spine's auth set it mounts alike. A spec added, dropped, or changed on one
 * side alone fails here.
 *
 * The frontend never sees a backend's auth shape, so nothing else catches a
 * method one side calls account-grain and the other gates on an actor. zzz's
 * frontend lists only its own specs, so the declared side adds fuz_app's spec
 * modules for the auth set (`build_auth_spec_set` on the Rust side).
 *
 * The server's side is `_testing_action_manifest`, which `testing_zzzd` builds
 * over the assembled spec list (its `final_action_specs_factory` seam);
 * `assert_frontend_specs_registered` leaves the protocol and `_testing_*`
 * actions out of both manifests.
 *
 * @module
 */

import { test } from 'vitest';
import { assert_frontend_specs_registered } from '@fuzdev/fuz_app/testing/cross_backend/action_manifest_parity.ts';
import { inject_backend_handle } from '@fuzdev/fuz_app/testing/cross_backend/provided_context.ts';
import { all_account_action_specs } from '@fuzdev/fuz_app/auth/account_action_specs.ts';
import { all_admin_action_specs } from '@fuzdev/fuz_app/auth/admin_action_specs.ts';
import { all_role_grant_offer_action_specs } from '@fuzdev/fuz_app/auth/role_grant_offer_action_specs.ts';

import { all_action_specs } from '#lib/action_specs.ts';

const handle = inject_backend_handle();

test("the request specs match the backend's registered specs", async () => {
	await assert_frontend_specs_registered(
		handle,
		[
			...all_account_action_specs,
			...all_admin_action_specs,
			...all_role_grant_offer_action_specs,
			...all_action_specs
		],
		{ label: 'the TS specs' }
	);
});
