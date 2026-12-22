import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { posix_basename } from '@fuzdev/fuz_util/path.ts';

import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';

/** The project at `root` as the daemon sends it: a plain directory at rev 1, unless overridden. */
export const create_project_info = (
	root: string,
	overrides?: Partial<ProjectInfoJson>
): ProjectInfoJson => {
	const dir = parse_or_throw(DiskfileDirectoryPath, root);
	return {
		root: dir,
		name: posix_basename(root),
		opened_at: '2026-01-01T00:00:00.000Z',
		kind: 'plain_dir',
		registry_path: null,
		fallback: null,
		entries: [],
		focused: [dir],
		ignored: {},
		rev: 1,
		...overrides
	};
};

export const DEV = parse_or_throw(DiskfileDirectoryPath, '/dev/');
export const APP = parse_or_throw(DiskfileDirectoryPath, '/dev/app/');
export const SITE = parse_or_throw(DiskfileDirectoryPath, '/dev/site/');

/**
 * The registry project at `DEV`, as the daemon stamped it at `rev`: `APP` and
 * `SITE` present, `gone` missing, `keys` refused.
 */
export const create_dev_registry_info = (
	focused: Array<DiskfileDirectoryPath>,
	rev = 1
): ProjectInfoJson =>
	create_project_info(DEV, {
		kind: 'registry',
		registry_path: parse_or_throw(DiskfilePath, '/dev/repos.toml'),
		entries: [
			{ key: 'app', kind: 'repo', dir: APP, state: 'present' },
			{ key: 'site', kind: 'repo', dir: SITE, state: 'present' },
			{
				key: 'gone',
				kind: 'repo',
				dir: parse_or_throw(DiskfileDirectoryPath, '/dev/gone/'),
				state: 'missing'
			},
			{
				key: 'keys',
				kind: 'reference',
				dir: parse_or_throw(DiskfileDirectoryPath, '/dev/keys/'),
				state: 'refused',
				reason: 'entry_not_confined'
			}
		],
		focused,
		rev
	});
