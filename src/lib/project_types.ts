import {
	array,
	literal,
	min_value,
	nullable,
	number,
	object,
	literals,
	optional,
	pipe,
	record,
	safe_integer,
	string,
	tagged_union,
	with_default,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import { Timestamp } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { cell_json_schema } from './cell_types.ts';
import { DiskfileDirectoryPath, DiskfilePath } from './diskfile_types.ts';

/**
 * Which rule rooted a project: a registry (`repos.toml`) at its root, the
 * git checkout holding the opened path, or the opened directory itself.
 */
export const ProjectKind = literals(['registry', 'git_repo', 'plain_dir']);
export type ProjectKind = Infer<typeof ProjectKind>;

/**
 * Where a registry entry's checkout stands: `present` at its `dir`,
 * `missing` (not yet cloned), or `refused` alone — it escapes the root, is
 * protected, can't be resolved, or isn't a directory — while the rest of the
 * project stands.
 */
export const ProjectEntryState = literals(['present', 'missing', 'refused']);
export type ProjectEntryState = Infer<typeof ProjectEntryState>;

/** A registry entry of an open project, as the daemon resolved it. */
export const ProjectEntryJson = object({
	/** The entry's key in its table. */
	key: string,
	/** Which table: an owned repo, or a reference checkout. */
	kind: literals(['repo', 'reference']),
	/** Where its checkout is: canonical when present, else the declared dir under the root. */
	dir: DiskfileDirectoryPath,
	state: ProjectEntryState,
	/** Why it's refused (`entry_not_confined`, `entry_unresolvable`, …), for a refused entry. */
	reason: optional(string)
});
export type ProjectEntryJson = Infer<typeof ProjectEntryJson>;

/**
 * Why a project opened as a git checkout or plain directory rather than as
 * the registry (`repos.toml`) found above the opened path: `unregistered` —
 * the path is in none of its present entries — or `registry_refused`, with
 * the daemon's `reason` (`registry_invalid`, `registry_untrusted`,
 * `registry_not_confined`, `registry_root_in_entry`, …): a registry inside
 * a checkout that couldn't be used, so the checkout opened instead.
 */
export const ProjectFallbackJson = tagged_union('kind', [
	object({
		kind: literal('unregistered'),
		/** The registry file passed over. */
		registry_path: DiskfilePath
	}),
	object({
		kind: literal('registry_refused'),
		/** The registry file passed over. */
		registry_path: DiskfilePath,
		/** Why it was refused. */
		reason: string
	})
]);
export type ProjectFallbackJson = Infer<typeof ProjectFallbackJson>;

/**
 * A lifecycle rev: the daemon bumps it on every change to its open projects
 * and stamps it on what changed, so a client applies a project's state only
 * when it's newer than the state it holds, whatever order replies and
 * notifications arrive in. Seeded from the clock (microseconds since the
 * epoch) at boot, so revs keep increasing across restarts; below 2^53, so
 * exact as a JSON number.
 */
export const ProjectRev = pipe(number, safe_integer, min_value(0));
export type ProjectRev = Infer<typeof ProjectRev>;

/**
 * What the file index leaves out under one focused directory on git's rule:
 * the daemon's answer, which replaces the client's fixed names there.
 */
export const ProjectIgnoredJson = object({
	/**
	 * Relative to the directory, sorted: each directory git prunes whole with
	 * a trailing `/` (the directory itself, ignored whole, as `./`), and each
	 * file it skips alone without one.
	 *
	 * The daemon sorts by Rust's byte order, which differs from JS string
	 * order (UTF-16 code units) for non-BMP characters, so the client looks
	 * paths up in a set (`Project.ignore_rules`, read by
	 * `to_unindexed_part`), never by binary search on this order.
	 */
	paths: array(string),
	/**
	 * The directories holding a repo of their own — a nested repo, a
	 * submodule, populated or not — which the daemon doesn't index and git's
	 * paths never name: relative to the directory, sorted, each with a
	 * trailing `/`. Read by `to_unindexed_part` as a `nested` part.
	 */
	nested: array(string),
	/**
	 * Bumped each time the daemon re-pruned the directory without sending a
	 * `filer_change` per file — too many changed at once (a `node_modules/`
	 * un-ignored) — so a client seeing it move pulls the directory's files
	 * whole (`repo_files`).
	 */
	resyncs: pipe(number, safe_integer, min_value(0))
});
export type ProjectIgnoredJson = Infer<typeof ProjectIgnoredJson>;

/**
 * The wire format of an open project, shared between frontend and backend —
 * in action spec inputs and outputs, and the `Project` cell's JSON.
 */
export const ProjectInfoJson = object({
	/** The project's root, canonical — its identity. */
	root: DiskfileDirectoryPath,
	/** The root's basename. */
	name: string,
	/** UTC ISO timestamp of when the project was first opened. */
	opened_at: Timestamp,
	kind: ProjectKind,
	/** The registry file as found at the root, for a registry project. */
	registry_path: nullable(DiskfilePath),
	/** A registry's entries in its order; empty for other kinds. */
	entries: array(ProjectEntryJson),
	/** The registry passed over, for a checkout or plain directory opened under one. */
	fallback: nullable(ProjectFallbackJson),
	/**
	 * The focused directories, each indexed whole, sorted. Opening a path
	 * focuses the repo holding it, and `repo_focus` / `repo_unfocus` a
	 * registry's entries one by one; a checkout's or plain directory's root is
	 * its one. A registry's root is indexed at its top level alone, so an
	 * unfocused entry has no files.
	 */
	focused: array(DiskfileDirectoryPath),
	/**
	 * What git ignores under each focused directory on git's rule, keyed by
	 * the directory. A focused directory without an entry is on fixed names
	 * (a plain directory, or git unusable), and a registry's root, indexed at
	 * its top level, never has one.
	 */
	ignored: record(ProjectIgnoredJson),
	/** The rev at which this project last changed — on a close, the close's own. */
	rev: ProjectRev
});
export type ProjectInfoJson = Infer<typeof ProjectInfoJson>;

/**
 * Whether every indexed directory of an open project has a file watch.
 * `degraded` means the OS ran out of watches (inotify's `max_user_watches`),
 * no watcher could be created, or a directory went missing: the directories
 * without a watch are rescanned every few seconds, so their changes show up
 * late.
 */
export const ProjectWatchStatus = literals(['full', 'degraded']);
export type ProjectWatchStatus = Infer<typeof ProjectWatchStatus>;

export const ProjectJson = cell_json_schema(
	{
		root: DiskfileDirectoryPath,
		name: with_default(string, ''),
		opened_at: with_default(string, ''),
		kind: with_default(ProjectKind, 'plain_dir'),
		registry_path: with_default(nullable(DiskfilePath), null),
		entries: with_default_fn(array(ProjectEntryJson), () => []),
		fallback: with_default(nullable(ProjectFallbackJson), null),
		focused: with_default_fn(array(DiskfileDirectoryPath), () => []),
		ignored: with_default_fn(record(ProjectIgnoredJson), () => ({})),
		/**
		 * The rev of the state held (`ProjectRev`), `-1` when unknown — a
		 * project not from the daemon, or one held across a restart, which any
		 * state from the daemon replaces.
		 */
		rev: with_default(number, -1)
	},
	'Project'
);
export type ProjectJson = Infer<typeof ProjectJson>;
export type ProjectJsonInput = InferInput<typeof ProjectJson>;
