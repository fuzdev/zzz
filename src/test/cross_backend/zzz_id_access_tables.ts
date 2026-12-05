/**
 * zzz's id-access census tables, shared by the in-process census
 * (`id_access_census.test.ts`) and the `describe_spine_cross_suites` call.
 *
 * @module
 */

import type { IdAccessOverride } from '@fuzdev/fuz_app/id_access.ts';
import { DEFAULT_OFFER_AUTHORIZE_ID_ACCESS_OVERRIDES } from '@fuzdev/fuz_app/testing/cross_backend/id_access_census.ts';

/** zzz's own id-shaped fields that name no row, `method.field` → why. */
export const ZZZ_ID_ACCESS_EXEMPTIONS: Readonly<Record<string, string>> = {
	'diskfile_update.expected_hash':
		'an optimistic-concurrency precondition compared with the hash of a file the caller can already read',
	'completion_create._meta.progressToken':
		"a correlation id the client chooses; progress goes to the caller's own connection",
	'terminal_create.display.preset_id':
		'a client-side preset id the daemon stores and lists back to its owner, never resolving it'
};

/** The kinds zzz's mounting gives the spine's `delegated` fields: it keeps the default offer predicate. */
export const ZZZ_ID_ACCESS_OVERRIDES: Readonly<Record<string, IdAccessOverride>> =
	DEFAULT_OFFER_AUTHORIZE_ID_ACCESS_OVERRIDES;
