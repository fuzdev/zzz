import { create_context } from '@fuzdev/fuz_ui/context_helpers.ts';

import { Frontend, frontend_context, type FrontendOptions } from './frontend.svelte.ts';
import { cell_classes } from './cell_classes.ts';
import { WEBSOCKET_URL, API_URL, API_URL_FOR_HTTP_RPC } from './constants.ts';

// TODO some of this is awkward -- the idea
// is that this `App` is specific to the Zzz frontend application,
// and each project can create its own like this, if desired, or use the Frontend directly some other way

// TODO use this instead of `frontend_context` in non-core usages for type safety
/** `frontend_context`, typed to give the `App`. The two share one value. */
export const app_context: ReturnType<typeof create_context<App>> = frontend_context;

export interface AppOptions extends FrontendOptions {}

/**
 * zzz's own `Frontend`. The cell classes and the three URLs default to the app's
 * (`cell_classes.ts`, `constants.ts`), so a `null` URL gets the default here,
 * where a bare `Frontend` goes without.
 */
export class App extends Frontend {
	constructor(options?: AppOptions) {
		const o = { ...options };
		if (!o.http_rpc_url) o.http_rpc_url = API_URL_FOR_HTTP_RPC;
		if (!o.socket_url) o.socket_url = WEBSOCKET_URL;
		if (!o.api_url) o.api_url = API_URL;
		if (!o.cell_classes) o.cell_classes = cell_classes;
		super(o);
	}
}
