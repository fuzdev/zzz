import { defineParams } from '@sveltejs/kit/params';

import { parse_url_param_uuid } from '#lib/nav.ts';

/**
 * The routes' param matchers. `uuid` matches a chat's or a prompt's id;
 * anything else matches no route, so the page renders SvelteKit's 404, as
 * an unknown path does — only a typed URL makes one.
 */
export const params = defineParams({
	uuid: (param) => parse_url_param_uuid(param) ?? undefined
});
