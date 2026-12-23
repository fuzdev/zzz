import type { Gen } from '@fuzdev/gro/gen.ts';
import {
	ImportBuilder,
	compose_gen_file,
	generate_frontend_action_handlers,
	generate_typed_action_event_alias
} from '@fuzdev/fuz_app/actions/action_codegen.ts';

import { all_action_specs } from './action_specs.ts';

/**
 * Generates the `FrontendActionHandlers` type, the phases of each action by its
 * spec's `initiator`.
 *
 * `include_protocol_actions: true` keeps the protocol actions' slots, to match the
 * generated `ActionMethod`. zzz leaves them undefined: the dispatcher handles
 * those actions.
 *
 * @nodocs
 */
export const gen: Gen = ({ origin_path }) => {
	const imports = new ImportBuilder();
	return compose_gen_file({
		origin_path,
		imports,
		blocks: [
			generate_typed_action_event_alias(imports),
			generate_frontend_action_handlers(all_action_specs, imports, {
				include_protocol_actions: true
			})
		]
	});
};
