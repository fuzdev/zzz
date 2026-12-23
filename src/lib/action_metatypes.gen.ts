import type { Gen } from '@fuzdev/gro/gen.ts';
import {
	type ActionMethodEnumKind,
	ImportBuilder,
	compose_gen_file,
	generate_action_method_enums,
	generate_frontend_actions_api
} from '@fuzdev/fuz_app/actions/action_codegen.ts';

import { all_action_specs } from './action_specs.ts';

/** The method enums that include fuz_app's protocol actions of their kind, such as `ActionMethod`. */
const OPEN_UNION_KINDS: ReadonlySet<ActionMethodEnumKind> = new Set([
	'all',
	'request_response',
	'remote_notification',
	'local_call',
	'frontend',
	'backend'
]);
/**
 * The method enums that leave out the protocol actions, which the dispatcher
 * handles itself, such as `BackendRequestResponseMethod`.
 */
const HANDLER_NARROW_KINDS: ReadonlySet<ActionMethodEnumKind> = new Set([
	'frontend_handled',
	'backend_handled',
	'broadcast'
]);

/**
 * Generates `action_metatypes.ts` from the action specs: the method enums and
 * `FrontendActionsApi`, whose methods include the protocol actions
 * (`app.api.heartbeat()`).
 *
 * @nodocs
 */
export const gen: Gen = ({ origin_path }) => {
	const imports = new ImportBuilder();
	return compose_gen_file({
		origin_path,
		imports,
		blocks: [
			generate_action_method_enums(all_action_specs, imports, {
				emit: OPEN_UNION_KINDS,
				include_protocol_actions: true
			}),
			generate_action_method_enums(all_action_specs, imports, {
				emit: HANDLER_NARROW_KINDS
			}),
			generate_frontend_actions_api(all_action_specs, imports, {
				include_protocol_actions: true
			})
		]
	});
};
