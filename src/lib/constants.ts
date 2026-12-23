/**
 * The `PUBLIC_ZZZ_*` environment variables, parsed and with their defaults
 * applied: import these rather than the variables.
 *
 * Only SvelteKit code can import this module, since `$app/env/public` doesn't
 * exist outside its build.
 *
 * @module
 */

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import {
	PUBLIC_ZZZ_SERVER_HOST,
	PUBLIC_ZZZ_SERVER_PORT,
	PUBLIC_ZZZ_SERVER_PROTOCOL,
	PUBLIC_ZZZ_SERVER_API_PATH,
	PUBLIC_ZZZ_WEBSOCKET_URL
} from '$app/env/public';

import { PathWithLeadingSlash, PathWithoutTrailingSlash } from './path_schemas.ts';

// TODO a lot of these need to be moved to env or config etc
// and maybe some need to be derived (in some/all cases)

// TODO better validation

// TODO maybe remove the SERVER_ prefixes

/**
 * The page's own origin in the browser, `null` during SSR/prerender.
 * Server URLs default to it, so a UI served by `zzzd` talks to the daemon
 * that served it, on whatever host and port that is.
 */
const PAGE_ORIGIN: string | null = typeof location === 'undefined' ? null : location.origin;

export const SERVER_PROTOCOL: string = PUBLIC_ZZZ_SERVER_PROTOCOL || 'http';

export const SERVER_HOST: string = PUBLIC_ZZZ_SERVER_HOST || 'localhost';

/**
 * The server the UI talks to, an origin with no trailing slash:
 * `PUBLIC_ZZZ_SERVER_*` when `PUBLIC_ZZZ_SERVER_PORT` is set and not blank
 * (dev: the Vite server, which proxies `/api`), else the page's origin (the UI
 * served by `zzzd`). Without such a port it is empty during SSR/prerender,
 * making the API URLs root-relative there.
 */
export const SERVER_URL: string = PUBLIC_ZZZ_SERVER_PORT.trim()
	? `${SERVER_PROTOCOL}://${SERVER_HOST}:${PUBLIC_ZZZ_SERVER_PORT}`
	: (PAGE_ORIGIN ?? '');

export const CONTENT_PREVIEW_LENGTH = 100;

/**
 * The path of the API's routes: `PUBLIC_ZZZ_SERVER_API_PATH`, given a leading
 * slash and stripped of one trailing slash, or `/api` when it's unset or `/`.
 */
export const API_PATH: string =
	(PUBLIC_ZZZ_SERVER_API_PATH &&
		parse_or_throw(
			PathWithoutTrailingSlash,
			parse_or_throw(PathWithLeadingSlash, PUBLIC_ZZZ_SERVER_API_PATH)
		)) ||
	'/api';

export const API_URL: string = SERVER_URL + API_PATH;

export const API_PATH_FOR_HTTP_RPC: string = API_PATH + '/rpc';

export const API_URL_FOR_HTTP_RPC: string = SERVER_URL + API_PATH_FOR_HTTP_RPC;

/**
 * The WebSocket endpoint's URL: `PUBLIC_ZZZ_WEBSOCKET_URL` when set (dev:
 * `zzzd` directly), else `/ws` under `API_PATH` on the page's origin (the Vite
 * dev proxy carries WebSockets too). Empty during SSR/prerender when unset.
 */
export const WEBSOCKET_URL: string = PUBLIC_ZZZ_WEBSOCKET_URL
	? parse_or_throw(PathWithoutTrailingSlash, PUBLIC_ZZZ_WEBSOCKET_URL)
	: PAGE_ORIGIN
		? PAGE_ORIGIN.replace(/^http/, 'ws') + API_PATH + '/ws'
		: '';
