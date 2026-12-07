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
 * over the assembled spec list (its `final_action_specs_factory` seam). The
 * protocol actions are out of both manifests, and the `_testing_*` actions are
 * dropped from the server's: they're test seams, not the frontend's surface.
 *
 * @module
 */

import { test } from 'vitest';
import { is_protocol_action_method } from '@fuzdev/fuz_app/actions/action_codegen.ts';
import type { RequestResponseActionSpec } from '@fuzdev/fuz_app/actions/action_spec.ts';
import { build_action_manifest } from '@fuzdev/fuz_app/testing/cross_backend/action_manifest.ts';
import { assert_action_manifests_equal } from '@fuzdev/fuz_app/testing/cross_backend/action_manifest_parity.ts';
import { inject_backend_handle } from '@fuzdev/fuz_app/testing/cross_backend/provided_context.ts';
import { capture_action_manifest } from '@fuzdev/fuz_app/testing/cross_backend/setup.ts';
import { all_account_action_specs } from '@fuzdev/fuz_app/auth/account_action_specs.ts';
import { all_admin_action_specs } from '@fuzdev/fuz_app/auth/admin_action_specs.ts';
import { all_role_grant_offer_action_specs } from '@fuzdev/fuz_app/auth/role_grant_offer_action_specs.ts';

import { all_action_specs } from '#lib/action_specs.ts';

const handle = inject_backend_handle();

test("the request specs match the backend's registered specs", async () => {
	const declared = build_action_manifest(
		// requests the backend answers: a request it initiates has no handler there
		[
			...all_account_action_specs,
			...all_admin_action_specs,
			...all_role_grant_offer_action_specs,
			...all_action_specs
		].filter(
			(spec): spec is RequestResponseActionSpec =>
				spec.kind === 'request_response' &&
				spec.initiator !== 'backend' &&
				!is_protocol_action_method(spec.method)
		)
	);
	const registered = await capture_action_manifest(handle);

	assert_action_manifests_equal(
		declared,
		{ methods: registered.methods.filter((entry) => !entry.method.startsWith('_testing_')) },
		{ a: 'the TS specs', b: 'testing_zzzd' }
	);
});
