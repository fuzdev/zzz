/**
 * fuz_app's registry invariants over `all_action_specs`, the registry the
 * frontend client carries (zzz's specs, the UI intents, and the protocol
 * actions): methods unique, the generated `ActionMethod` and `ActionSpecs`
 * holding exactly these specs, and every input accepting `{}` also accepting
 * `undefined` — codegen types such an input as optional, so one that refuses
 * `undefined` lets a no-argument call typecheck and then fail at parse.
 *
 * They hold that `undefined` parses, not what it parses to, so an input with a
 * default of its own has its value tested here too.
 *
 * @module
 */

import { describe_action_spec_invariants } from '@fuzdev/fuz_app/testing/action_spec_invariants.ts';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { assert, test } from 'vitest';

import { ActionSpecs } from '#lib/action_collections.ts';
import { ActionMethod } from '#lib/action_metatypes.ts';
import { all_action_specs, TerminalCreateInput } from '#lib/action_specs.ts';

describe_action_spec_invariants({
	specs: all_action_specs,
	method_enum: ActionMethod,
	collections: ActionSpecs
});

// fuz_schema returns a default without validating it
test('terminal_create with no input is terminal_create with an empty one', () => {
	assert.deepEqual(
		parse_or_throw(TerminalCreateInput, undefined),
		parse_or_throw(TerminalCreateInput, {})
	);
});
