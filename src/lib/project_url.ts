import type { DiskfileDirectoryPath } from './diskfile_types.ts';

/** The URL's query param naming the window's project — see `ProjectUrlSync`. */
export const PROJECT_URL_PARAM = 'project';

/**
 * The `?project=` value for a project's root: `~/`-relative under the
 * daemon's home, else absolute, without the trailing `/` — what
 * `parse_project_path` reads back.
 *
 * @param root - the project's root, with its trailing `/`
 * @param home_dir - the daemon's home, `null` when it has none
 */
export const to_project_url_param = (
	root: DiskfileDirectoryPath,
	home_dir: DiskfileDirectoryPath | null
): string => {
	const path = root.slice(0, -1);
	if (home_dir !== null && root.startsWith(home_dir) && root !== home_dir) {
		return '~/' + path.slice(home_dir.length);
	}
	return path;
};

/**
 * A copy of `url` with its `?project=` set to `param`, or removed for `null`
 * — the other params kept as written, and the value's `/` and `~` left
 * readable (`?project=~/dev/zzz`), which `URLSearchParams` would encode.
 */
export const to_project_url = (url: { readonly href: string }, param: string | null): URL => {
	const next = new URL(url.href);
	const pairs = next.search
		.slice(1)
		.split('&')
		.filter((pair) => pair && pair.split('=', 1)[0] !== PROJECT_URL_PARAM);
	if (param !== null) {
		pairs.push(`${PROJECT_URL_PARAM}=${encodeURIComponent(param).replaceAll('%2F', '/')}`);
	}
	next.search = pairs.length ? '?' + pairs.join('&') : '';
	return next;
};
