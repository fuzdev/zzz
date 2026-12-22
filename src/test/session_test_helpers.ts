/**
 * What the daemon sends: session snapshots, and the `filer_change` and
 * `project_changed` notifications after one.
 *
 * @module
 */

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { SessionLoadData } from '#lib/action_specs.ts';
import {
	DiskfileDirectoryPath,
	DiskfilePath,
	type DiskfileChangeType,
	type SerializableDisknode
} from '#lib/diskfile_types.ts';
import type { Frontend } from '#lib/frontend.svelte.ts';
import type { ProjectInfoJson } from '#lib/project_types.ts';

/** A snapshot of a daemon at `/zzz/` with nothing open, from an instance of its own unless given one. */
export const create_session_data = (overrides?: Partial<SessionLoadData>): SessionLoadData => ({
	zzz_dir: parse_or_throw(DiskfileDirectoryPath, '/zzz/'),
	scoped_dirs: [],
	home_dir: null,
	files: [],
	file_roots: [parse_or_throw(DiskfileDirectoryPath, '/zzz/')],
	provider_status: [],
	projects: [],
	projects_rev: 1,
	terminals: [],
	jobs: [],
	server_instance_id: create_uuid(),
	...overrides
});

/**
 * A disknode as the backend sends it — metadata only, `mtime` telling versions
 * apart — from the filer at the path's first directory (`/ws/` for `/ws/a/b.txt`).
 */
export const create_disknode = (path: string, mtime = 1): SerializableDisknode => ({
	id: parse_or_throw(DiskfilePath, path),
	source_dir: parse_or_throw(DiskfileDirectoryPath, path.slice(0, path.indexOf('/', 1) + 1)),
	size: 1,
	ctime: 1,
	mtime
});

export const receive_filer_change = (
	app: Frontend,
	type: DiskfileChangeType,
	path: DiskfilePath,
	mtime?: number
): void =>
	app.diskfiles.handle_change({
		change: { type, path },
		disknode: create_disknode(path, mtime)
	});

/** Delivers a `project_changed` notification through the real handler. */
export const receive_project_change = (
	app: Frontend,
	type: 'open' | 'update' | 'close',
	project: ProjectInfoJson
): void =>
	(app.action_handlers.project_changed as unknown as { receive: (event: unknown) => void }).receive(
		{ data: { input: { type, project } } }
	);
