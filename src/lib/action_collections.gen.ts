import type { Gen } from '@fuzdev/gro/gen.ts';
import {
	ImportBuilder,
	compose_gen_file,
	generate_action_event_datas,
	generate_action_inputs_outputs,
	generate_action_specs_record
} from '@fuzdev/fuz_app/actions/action_codegen.ts';

import { all_action_specs } from './action_specs.ts';

/**
 * Generates `action_collections.ts`: the record of every spec by method, and the
 * typed inputs, outputs, and event data by method. fuz_app's protocol actions are
 * included, so `ActionInputs[method]` resolves for every `ActionMethod`.
 *
 * @nodocs
 */
export const gen: Gen = ({ origin_path }) => {
	const imports = new ImportBuilder();
	const options = { include_protocol_actions: true };
	return compose_gen_file({
		origin_path,
		imports,
		blocks: [
			generate_action_specs_record(all_action_specs, imports, options),
			generate_action_inputs_outputs(all_action_specs, imports, options),
			// `collections_path` is left unset: `ActionInputs` and `ActionOutputs` are in this
			// same output, so they need no import
			generate_action_event_datas(all_action_specs, imports, options)
		]
	});
};
