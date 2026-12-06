/**
 * A reactive stand-in for SvelteKit's `$app/state` — `page` with the route
 * and params zzz's routes would match, and `navigating` — with a history
 * that `fake_goto` moves as SvelteKit's `goto` does.
 */

export interface FakePage {
	url: URL;
	route: { id: string | null };
	params: Record<string, string>;
	state: Record<string, unknown>;
}

export const fake_page: FakePage = $state({
	url: new URL('http://localhost/'),
	route: { id: '/' },
	params: {},
	state: {}
});

/** `$app/state`'s `navigating`: `type` set while a navigation is under way. */
export const fake_navigating: { type: string | null } = $state({ type: null });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATIC_ROUTES = [
	'/',
	'/about',
	'/actions',
	'/capabilities',
	'/chats',
	'/files',
	'/jobs',
	'/models',
	'/projects',
	'/prompts',
	'/providers',
	'/recordings',
	'/settings',
	'/tabs'
];

/** The route zzz's `src/routes` would match for `pathname`, and its params, decoded. */
export const to_fake_route = (
	pathname: string
): { id: string | null; params: Record<string, string> } => {
	if (STATIC_ROUTES.includes(pathname)) return { id: pathname, params: {} };
	if (pathname.startsWith('/files/')) {
		const path = pathname.slice('/files/'.length).split('/').map(decodeURIComponent).join('/');
		return { id: '/files/[...path]', params: { path } };
	}
	const [, first, second, ...rest] = pathname.split('/');
	if (second === undefined || rest.length) return { id: null, params: {} };
	const param = decodeURIComponent(second);
	switch (first) {
		case 'chats':
			return UUID.test(param)
				? { id: '/chats/[chat_id=uuid]', params: { chat_id: param } }
				: { id: null, params: {} };
		case 'terminals':
			return UUID.test(param)
				? { id: '/terminals/[terminal_id=uuid]', params: { terminal_id: param } }
				: { id: null, params: {} };
		case 'prompts':
			return UUID.test(param)
				? { id: '/prompts/[prompt_id=uuid]', params: { prompt_id: param } }
				: { id: null, params: {} };
		case 'models':
		case 'providers':
			return { id: `/${first}/[slug]`, params: { slug: param } };
		default:
			return { id: null, params: {} };
	}
};

let entries: Array<URL> = [];
let index = 0;

const show = (url: URL): void => {
	const { id, params } = to_fake_route(url.pathname);
	fake_page.url = url;
	fake_page.route = { id };
	fake_page.params = params;
};

/** Starts the history at `href`, a loaded page. */
export const reset_fake_history = (href: string): void => {
	entries = [new URL(href)];
	index = 0;
	fake_navigating.type = null;
	show(entries[0]!);
};

/**
 * What `goto` does, in the kit's order: `navigating` set, a turn later the
 * entry written and `page` updated, then `navigating` cleared — an effect
 * reading both sees the old `page.url` while the navigation is under way.
 */
export const fake_goto = async (
	url: string | URL,
	options?: { replace?: boolean; reset?: boolean }
): Promise<void> => {
	fake_navigating.type = 'goto';
	await Promise.resolve();
	const entry = new URL(String(url), 'http://localhost/');
	if (options?.replace) {
		entries[index] = entry;
	} else {
		entries = entries.slice(0, index + 1);
		entries.push(entry);
		index++;
	}
	show(entry);
	await Promise.resolve();
	fake_navigating.type = null;
};

/** The browser's back button. */
export const fake_back = (): void => {
	if (index === 0) return;
	index--;
	show(entries[index]!);
};

/** The browser's forward button. */
export const fake_forward = (): void => {
	if (index === entries.length - 1) return;
	index++;
	show(entries[index]!);
};

/** The history's hrefs, and which is current. */
export const fake_history = (): { hrefs: Array<string>; index: number } => ({
	hrefs: entries.map((entry) => entry.href),
	index
});
