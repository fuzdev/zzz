import type { Result } from '@fuzdev/fuz_util/result.ts';
import type { JsonrpcErrorObject } from '@fuzdev/fuz_app/http/jsonrpc.ts';

import { type Datetime } from './datetime.ts';
import { Cell, type CellOptions } from './cell.svelte.ts';
import type { DiskfileDirectoryPath, DiskfilePath } from './diskfile_types.ts';
import { to_home_path, type FileIndexIgnoreRule } from './diskfile_helpers.ts';
import {
	ProjectJson,
	type ProjectEntryJson,
	type ProjectFallbackJson,
	type ProjectIgnoredJson,
	type ProjectKind,
	type ProjectWatchStatus
} from './project_types.ts';

export interface ProjectOptions extends CellOptions<typeof ProjectJson> {}

/**
 * An open project: a root directory the daemon serves — one scoped root —
 * and the directories in it that are focused, which its file index covers.
 * Keyed by `root`. Focus is the daemon's, shared by every client, and lasts
 * until it's unfocused (`unfocus_repo`, a registry's entries only) or the
 * project closes.
 */
export class Project extends Cell<typeof ProjectJson> {
	root: DiskfileDirectoryPath = $state.raw()!;
	name: string = $state.raw()!;
	opened_at: Datetime = $state.raw()!;
	kind: ProjectKind = $state.raw()!;
	registry_path: DiskfilePath | null = $state.raw()!;
	entries: Array<ProjectEntryJson> = $state.raw()!;
	fallback: ProjectFallbackJson | null = $state.raw()!;
	focused: Array<DiskfileDirectoryPath> = $state.raw()!;
	ignored: Record<string, ProjectIgnoredJson> = $state.raw()!;
	rev: number = $state.raw()!;

	/**
	 * Whether the daemon watches every indexed directory of this project, as
	 * of the last `project_open` — `degraded` means some are only rescanned
	 * periodically. Transient client state, not serialized.
	 */
	watch_status: ProjectWatchStatus = $state.raw('full');

	/**
	 * The directory this client's last open of the project focused, or
	 * `null` — where new files go by default (`Diskfiles.new_files_dir`).
	 * Transient client state, not serialized.
	 */
	last_focus: DiskfileDirectoryPath | null = $state.raw(null);

	/** The root as zzz prints it, `~`-relative under the daemon's home (`to_home_path`). */
	readonly root_label: string = $derived(to_home_path(this.root, this.app.home_dir));

	/**
	 * Where new files and folders go: the last open's focus while it's still
	 * focused, else the root.
	 */
	readonly new_files_dir: DiskfileDirectoryPath = $derived(
		this.last_focus !== null && this.focused.includes(this.last_focus) ? this.last_focus : this.root
	);

	/**
	 * The git rule of each focused directory the daemon indexes by git's
	 * answer (`ignored`), by directory — rebuilt when a refresh replaces
	 * `ignored`, so the links, the tree, and the create notice that read it
	 * follow. A focused directory without an entry is on fixed names.
	 */
	readonly ignore_rules: ReadonlyMap<string, FileIndexIgnoreRule> = $derived.by(() => {
		const rules: Map<string, FileIndexIgnoreRule> = new Map();
		for (const [dir, { paths, nested }] of Object.entries(this.ignored)) {
			rules.set(dir, { kind: 'git', paths: new Set(paths), nested: new Set(nested) });
		}
		return rules;
	});

	/**
	 * What a reopen restores after a daemon restart: each focused directory,
	 * requested as the focus of an open of the root, or the root alone when
	 * none is.
	 */
	readonly reopen_paths: Array<DiskfileDirectoryPath> = $derived(
		this.focused.length ? this.focused : [this.root]
	);

	constructor(options: ProjectOptions) {
		super(ProjectJson, options);
		this.init();
	}

	/** Focuses `dir`, one of this registry's present entries — see `Projects.focus_repo`. */
	focus_repo(
		dir: DiskfileDirectoryPath
	): Promise<Result<{ value: Project | null }, { error: JsonrpcErrorObject }>> {
		return this.app.projects.focus_repo(this.root, dir);
	}

	/** Unfocuses `dir`, one of this registry's entries — see `Projects.unfocus_repo`. */
	unfocus_repo(
		dir: DiskfileDirectoryPath
	): Promise<Result<{ value: Project | null }, { error: JsonrpcErrorObject }>> {
		return this.app.projects.unfocus_repo(this.root, dir);
	}
}
