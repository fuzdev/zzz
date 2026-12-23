import {
	array,
	nullable,
	with_default,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import { SvelteSet } from 'svelte/reactivity';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import type { Result } from '@fuzdev/fuz_util/result.ts';
import type { JsonrpcErrorObject } from '@fuzdev/fuz_app/http/jsonrpc.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import { create_single_index } from './indexed_collection_helpers.svelte.ts';
import { Project } from './project.svelte.ts';
import {
	ProjectJson,
	type ProjectIgnoredJson,
	type ProjectInfoJson,
	type ProjectJsonInput
} from './project_types.ts';
import type { DiskfileDirectoryPath, DiskfilePath } from './diskfile_types.ts';
import { decode_snapshot_files, type FileIndexIgnoreRule } from './diskfile_helpers.ts';
import type { ProjectFocusRefusal } from './action_specs.ts';
import { ERROR_PROJECT_NOT_OPEN, ERROR_REPO_NOT_FOCUSED } from './project_helpers.ts';

export const ProjectsJson = cell_json_schema(
	{
		items: with_default_fn(array(ProjectJson), () => []),
		active_id: with_default(nullable(Uuid), null)
	},
	'Projects'
);
export type ProjectsJson = Infer<typeof ProjectsJson>;
export type ProjectsJsonInput = InferInput<typeof ProjectsJson>;

export interface ProjectsOptions extends CellOptions<typeof ProjectsJson> {}

export interface ProjectOpened {
	/**
	 * The project as held here once the reply is applied, or `null` when this
	 * client has already seen it closed since.
	 */
	project: Project | null;
	/**
	 * The directory the open focused, or `null` when it opened a registry, at
	 * its root or from a linked worktree outside it.
	 */
	focus: DiskfileDirectoryPath | null;
	/** Whether the open created the project on the daemon, rather than merging into one already open. */
	opened: boolean;
	/**
	 * The rev of the reply's state — older than `project.rev` when a newer
	 * change was applied here first.
	 */
	rev: number;
	/** Each of `options.focus` that didn't land, with the daemon's reason. */
	refused: Array<ProjectFocusRefusal>;
}

/** What the status bar says of the URL's project — see `Projects.url_notice`. */
export interface ProjectUrlNotice {
	readonly message: string;
	/**
	 * For a project not open, what a click opens (`path_open`) and the
	 * param's spelling of it; `null` for a refusal.
	 */
	readonly reopen: { readonly path: DiskfilePath; readonly label: string } | null;
}

/** What the projects view says of the last open — see `Projects.open_notice`. */
export interface ProjectOpenNotice {
	readonly message: string;
	/** Whether the open failed, `message` saying why. */
	readonly error: boolean;
}

/** What `Projects.reconcile` found of the held projects against a session snapshot. */
export interface ProjectsReconciled {
	/**
	 * Roots of held projects the snapshot doesn't list and that are no newer
	 * than it — closed on the daemon, or lost to a restart. Removed unless
	 * kept.
	 */
	unlisted: Array<DiskfileDirectoryPath>;
	/**
	 * Roots of held projects whose state is newer than the snapshot
	 * (`projects_rev`) — applied from a reply or notification after the
	 * snapshot was read, so its files under them may be older than what's
	 * here. The caller prunes nothing under them, and adds only the snapshot's
	 * files that the index still covers (`Diskfiles.is_indexed`).
	 */
	newer: Array<DiskfileDirectoryPath>;
	/**
	 * Roots the snapshot lists that the rev rule kept out, such as one closed
	 * here after the snapshot was read. The snapshot's files under them are
	 * added only where another root still indexes them.
	 */
	refused: Array<DiskfileDirectoryPath>;
}

/**
 * Whether the daemon resynced `dir` between two states of a project: its
 * `ignored` entry's `resyncs` count moved, or the entry came or went (a git
 * root falling back to fixed names) — either way the `filer_change`s for
 * what that re-prune changed may not have been sent, so the directory is
 * pulled.
 * A change of the paths alone isn't one: live-vetted files join the set
 * without the index changing, and a re-prune small enough to send its
 * changes sends them.
 */
export const is_resynced = (
	before: Readonly<Record<string, ProjectIgnoredJson>>,
	after: Readonly<Record<string, ProjectIgnoredJson>>,
	dir: DiskfileDirectoryPath
): boolean => (before[dir]?.resyncs ?? null) !== (after[dir]?.resyncs ?? null);

/** Collection of open projects, keyed by root. */
export class Projects extends Cell<typeof ProjectsJson> {
	readonly items: IndexedCollection<Project> = new IndexedCollection({
		dispose_item: (project) => project.dispose(),
		indexes: [
			create_single_index({
				key: 'by_root',
				extractor: (project) => project.root,
				immutable_key: true // `add` dedupes by root, and the root is never reassigned
			})
		]
	});

	active_id: Uuid | null = $state.raw()!;

	readonly active: Project | undefined = $derived(
		this.active_id ? this.items.by_id.get(this.active_id) : undefined
	);

	/**
	 * The open registry projects' present entries — their repos — by dir,
	 * each to its project: what the file tree shows under a registry's root,
	 * focused or not.
	 */
	readonly repos: ReadonlyMap<string, Project> = $derived.by(() => {
		const repos: Map<DiskfileDirectoryPath, Project> = new Map();
		for (const project of this.items.values) {
			if (project.kind !== 'registry') continue;
			for (const entry of project.entries) {
				if (entry.state === 'present') repos.set(entry.dir, project);
			}
		}
		return repos;
	});

	/**
	 * Every open project's `Project.ignore_rules` in one map, by focused
	 * directory: the roots whose filers index by git's answer. Two projects
	 * focusing one directory share its filer, so either's entry is its rule.
	 */
	readonly ignore_rules: ReadonlyMap<string, FileIndexIgnoreRule> = $derived.by(() => {
		const rules: Map<string, FileIndexIgnoreRule> = new Map();
		for (const project of this.items.values) {
			for (const [dir, rule] of project.ignore_rules) rules.set(dir, rule);
		}
		return rules;
	});

	/** The repos with a `focus_repo` or `unfocus_repo` in flight from this client, by dir. */
	readonly pending_repos: SvelteSet<DiskfileDirectoryPath> = new SvelteSet();

	constructor(options: ProjectsOptions) {
		super(ProjectsJson, options);

		this.decoders = {
			items: create_collection_decoder(
				() => this.items.clear(),
				(json) => this.add(json)
			)
		};

		this.init();
	}

	// not reactive — the rev rule's bookkeeping (see `#apply`)
	/**
	 * Per root closed here, a tombstone: the close's rev, or the rev held when
	 * the daemon gave none (`remove_by_root`), so an older reply or
	 * notification can't add the project back.
	 */
	readonly #closed: Map<DiskfileDirectoryPath, number> = new Map();
	/**
	 * The `projects_rev` of the last session snapshot applied. State of a
	 * root not held at or below it is stale: the snapshot listed the root, or
	 * saw it closed — so the tombstones at or below it are dropped.
	 */
	#floor = -1;
	/**
	 * Per held project, each focused directory with the rev of the state
	 * that focused it, or that last resynced it (`is_resynced`) — a
	 * `repo_files` reply read before it is of an earlier focus of the repo,
	 * or of the index a resync replaced, and dropped.
	 */
	readonly #focused_since: Map<DiskfileDirectoryPath, Map<DiskfileDirectoryPath, number>> =
		new Map();
	/** This client's opens and focuses in flight, whose replies carry files. */
	#in_flight = 0;
	/**
	 * Per root, the directories whose files a state applied here needs and
	 * no applied reply has carried yet, each with that state's rev — the root
	 * among them for a project new here. Held while this client's own opens
	 * and focuses are in flight: this client's own `project_changed` arrives
	 * before its own reply, which carries the files. Then each is pulled
	 * (`repo_files`), or the session resynced for a project new here.
	 */
	readonly #pending: Map<DiskfileDirectoryPath, Map<DiskfileDirectoryPath, number>> = new Map();
	/**
	 * The roots of `#pending` whose project is new here — the session is
	 * resynced for them. Apart from `#pending`'s root entry: a plain git
	 * checkout's root is also its one focus, pending when resynced, and
	 * that's pulled (`repo_files`), not a session resync.
	 */
	readonly #pending_new: Set<DiskfileDirectoryPath> = new Set();
	#received = 0;

	/**
	 * How many project states and closes from the daemon this has received —
	 * applied or dropped by the rev rule — a counter, compared before and
	 * after a session snapshot is in flight (`Frontend.receive_session`):
	 * across a restart revs can't order the new instance's state against the
	 * old one's, so dropped state counts too.
	 */
	get received(): number {
		return this.#received;
	}

	/**
	 * Adds a project as given, or updates the one at its root — local state,
	 * not the rev rule: for decoding and seeding. State from the daemon goes
	 * through `receive_remote_change`, the replies of `open` / `focus_repo`
	 * / `unfocus_repo`, `receive_closed`, and `reconcile`.
	 *
	 * @param options.activate - make it the active project when none is
	 *   (default `true`)
	 */
	add(json: ProjectJsonInput, options?: { activate?: boolean }): Project {
		const existing = this.get_by_root(json.root as DiskfileDirectoryPath);
		const project = existing ?? this.#create(json, options?.activate !== false);
		if (existing) existing.set_json_partial({ ...json, id: undefined });
		this.#track_focus(project, project.rev);
		return project;
	}

	#create(json: ProjectJsonInput, activate: boolean): Project {
		const project = new Project({ app: this.app, json });
		this.items.add(project);
		// before it's active, so it copies the layout the window shows
		this.app.workspaces.add(project.root);
		if (this.active_id === null && activate) this.active_id = project.id;
		return project;
	}

	/**
	 * Records when each of `project`'s focused directories was focused: `rev`
	 * for one newly focused, the earlier rev kept for one still focused.
	 */
	#track_focus(project: Project, rev: number): void {
		let since = this.#focused_since.get(project.root);
		if (!since) this.#focused_since.set(project.root, (since = new Map()));
		for (const dir of since.keys()) {
			if (!project.focused.includes(dir)) since.delete(dir);
		}
		for (const dir of project.focused) {
			if (!since.has(dir)) since.set(dir, rev);
		}
	}

	/**
	 * Applies a project's state from the daemon by the rev rule: a held
	 * project takes it only when `json.rev` is newer than the rev held, and a
	 * root not held is added only when `json.rev` beats its tombstone and the
	 * last snapshot's `projects_rev`. Older state is dropped whole — a reply's
	 * files with it (the callers check the rev held).
	 *
	 * A newer state that drops a focus leaves files here that the daemon no
	 * longer indexes, and stopping a filer deletes nothing here, so they're
	 * released (`Diskfiles.release_uncovered`). A kind change can drop one too,
	 * since a checkout's or plain directory's one focus is its root. The files
	 * of a repo that's no longer a present entry are released as well,
	 * focused or not, since an unfocused repo can still have held files here.
	 *
	 * A newer state that widens needs the files of what it added, which
	 * `covered` may carry; the rest go pending (see `#pending`). So does a
	 * focused directory the daemon resynced (`is_resynced`).
	 *
	 * @param covered - the directories whose files arrive with `json`: a
	 *   reply's, or `all` for a session snapshot, whose files cover every
	 *   project it lists
	 * @param activate - make a project new here the active one when none is
	 * @returns the project held at `json.root` afterward, if any, and whether
	 *   `json` was applied
	 */
	#apply(
		json: ProjectInfoJson,
		covered: ReadonlyArray<DiskfileDirectoryPath> | 'all',
		activate: boolean
	): { project: Project | undefined; applied: boolean } {
		this.#received++;
		const held = this.get_by_root(json.root);
		if (held) {
			if (json.rev <= held.rev) return { project: held, applied: false };
		} else if (json.rev <= Math.max(this.#closed.get(json.root) ?? -1, this.#floor)) {
			return { project: undefined, applied: false };
		}
		// a project held at an unknown rev (across a restart) is new here: what
		// this client has of it says nothing of what the daemon indexes now
		const before =
			held && held.rev >= 0
				? { kind: held.kind, focused: [...held.focused], ignored: held.ignored }
				: null;
		const was_focused = held ? [...held.focused] : [];
		const was_present = held
			? held.entries.filter((entry) => entry.state === 'present').map((entry) => entry.dir)
			: [];
		let project: Project;
		if (held) {
			held.set_json_partial({ ...json, id: undefined });
			project = held;
			if (!before) this.#focused_since.delete(json.root);
		} else {
			this.#closed.delete(json.root);
			project = this.#create(json, activate);
		}
		this.#track_focus(project, json.rev);

		// a focus dropped, or a repo no longer a present entry
		const released = new Set(was_focused.filter((dir) => !json.focused.includes(dir)));
		for (const dir of was_present) {
			if (!json.entries.some((entry) => entry.dir === dir && entry.state === 'present')) {
				released.add(dir);
			}
		}
		if (released.size) this.app.diskfiles.release_uncovered([...released]);

		// a pull read before a resync is of the index the resync replaced, so
		// it's dropped as one of an earlier focus is, in whatever order it lands
		if (before) {
			const since = this.#focused_since.get(json.root);
			for (const dir of json.focused) {
				if (is_resynced(before.ignored, json.ignored, dir)) {
					since?.set(dir, json.rev);
				}
			}
		}

		if (covered === 'all') return { project, applied: true };
		let pending = this.#pending.get(json.root);
		const needed =
			before === null
				? [json.root, ...json.focused]
				: json.focused.filter(
						(dir) => !before.focused.includes(dir) || is_resynced(before.ignored, json.ignored, dir)
					);
		for (const dir of needed) {
			if (covered.includes(dir)) continue;
			if (!pending) this.#pending.set(json.root, (pending = new Map()));
			pending.set(dir, json.rev);
		}
		if (before === null && pending?.has(json.root)) this.#pending_new.add(json.root);
		if (pending?.size === 0) this.#pending.delete(json.root);
		return { project, applied: true };
	}

	/**
	 * Drops what `#pending` holds of `covered` at or below `rev`: a reply at
	 * `rev` whose state is the one held carried their files.
	 */
	#settle(
		root: DiskfileDirectoryPath,
		covered: ReadonlyArray<DiskfileDirectoryPath>,
		rev: number
	): void {
		const pending = this.#pending.get(root);
		if (!pending) return;
		for (const dir of covered) {
			const since = pending.get(dir);
			// defensive: every caller settles at the rev held, so nothing pending is newer
			if (since !== undefined && since <= rev) pending.delete(dir);
		}
		if (!pending.has(root)) this.#pending_new.delete(root);
		if (pending.size === 0) this.#pending.delete(root);
	}

	/**
	 * Handles a `project_changed` open or update — broadcast for every change,
	 * this client's own included — by the rev rule (`ProjectRev`). The
	 * notification carries none of the files (a filer's initial scan
	 * broadcasts nothing), so what it adds is fetched once no open or focus
	 * of this client's is in flight: a new focus on a known project by
	 * pulling that repo alone (`repo_files`), a project new here (opened
	 * elsewhere — another tab, `zzz <path>`) by resyncing the session
	 * (`Frontend.resync_session`). A reply of this client's at or after the
	 * notification's rev that carries the files makes the fetch unneeded.
	 */
	receive_remote_change(json: ProjectInfoJson): void {
		this.#apply(json, [], false);
		this.#flush();
	}

	/**
	 * Applies a close at `rev` of the project at `root` — a `project_close`
	 * reply, or a `project_changed` close, this client's or another's — unless
	 * the state held is newer (opened again after the close), which it leaves
	 * as it is. Otherwise it leaves a tombstone, so no older reply or
	 * notification adds the project back, and removes the project if held.
	 * Its files no other root covers are released
	 * (`Diskfiles.release_uncovered`).
	 *
	 * @returns `false` when the state held is newer, else `true`, with no
	 *   project held too
	 */
	receive_closed(root: DiskfileDirectoryPath, rev: number): boolean {
		this.#received++;
		const held = this.get_by_root(root);
		if (held && held.rev > rev) return false;
		this.#closed.set(root, Math.max(this.#closed.get(root) ?? -1, rev));
		if (held) this.#remove_closed(held);
		return true;
	}

	/**
	 * Removes `project`, closed on the daemon, and releases its files
	 * (`Diskfiles.release_uncovered`). The removal comes first: it parks the
	 * project's tabs, which would otherwise keep their files.
	 */
	#remove_closed(project: Project): void {
		this.remove(project.id);
		this.app.diskfiles.release_uncovered([project.root]);
	}

	/**
	 * Fetches the files of `dir`, a focused repo of the project at `root`
	 * whose files no reply carried (`repo_files`), and reconciles them, never
	 * over what `filer_change` reported meanwhile, as a focus's reply is.
	 * A read of a focus older than the one held here is dropped: across an
	 * unfocus and a focus again, it would prune files created between. When
	 * the focus is gone by the time the reply lands (here, or
	 * `repo_not_focused` or `project_not_open` from the daemon), it does
	 * nothing: the change that dropped the focus settles it. Any other failure
	 * resyncs.
	 */
	async #pull_repo(root: DiskfileDirectoryPath, dir: DiskfileDirectoryPath): Promise<void> {
		const changes = this.app.diskfiles.track_changes();
		let result: Awaited<ReturnType<typeof this.app.api.repo_files>>;
		try {
			result = await this.app.api.repo_files({ root, dir });
		} finally {
			changes.stop();
		}
		if (!result.ok) {
			const { reason } = (result.error.data ?? {}) as { reason?: unknown };
			if (reason !== ERROR_REPO_NOT_FOCUSED && reason !== ERROR_PROJECT_NOT_OPEN) {
				this.app.resync_session();
			}
			return;
		}
		const since = this.#focused_since.get(root)?.get(dir);
		const project = this.get_by_root(root);
		if (!project || since === undefined || result.value.rev < since) return;
		project.watch_status = result.value.watch_status;
		this.app.diskfiles.reconcile(decode_snapshot_files(result.value.files), [dir], { changes });
	}

	/**
	 * Once no open or focus of this client's is in flight, fetches what
	 * `#pending` holds: each repo still focused pulled alone — a checkout's
	 * root too — or the session resynced for a project new here
	 * (`#pending_new`).
	 */
	#flush(): void {
		if (this.#in_flight > 0 || this.#pending.size === 0) return;
		const pending = Array.from(this.#pending);
		const pending_new = new Set(this.#pending_new);
		this.#pending.clear();
		this.#pending_new.clear();
		let resync = false;
		for (const [root, dirs] of pending) {
			const project = this.get_by_root(root);
			if (!project) continue;
			// a project new here: a registry's top level isn't a repo to pull
			if (pending_new.has(root)) {
				resync = true;
				continue;
			}
			for (const dir of dirs.keys()) {
				if (project.focused.includes(dir)) void this.#pull_repo(root, dir);
			}
		}
		if (resync) this.app.resync_session();
	}

	/**
	 * Opens the project holding `path` on the backend (`project_open`), which
	 * focuses the repo holding it (`ProjectOpened.focus` has the exceptions).
	 * The reply is applied by the rev rule (`ProjectRev`). Its files are applied
	 * only when its state is the one held, and never over what `filer_change`
	 * reported meanwhile (`Diskfiles.track_changes`).
	 *
	 * A project new here becomes the active one when none is. A load of the
	 * project's saved workspace under way is waited out, even one that fails
	 * (`Workspaces.resumed`).
	 *
	 * @param path - the file or directory to open; the daemon resolves its
	 * project, whose root may be far above it
	 * @param options.reconcile_files - replace the known files under the
	 * project's focused directories with its index (`Diskfiles.reconcile`)
	 * instead of only adding — for reopening a project whose files the app
	 * already has. Only focused directories are complete trees, so files
	 * elsewhere under the root are left alone.
	 * @param options.focus - registry entry dirs to focus in the same open,
	 * each landing or refused alone (`ProjectOpened.refused`)
	 */
	async open(
		path: DiskfilePath,
		options?: { reconcile_files?: boolean; focus?: ReadonlyArray<DiskfileDirectoryPath> }
	): Promise<Result<{ value: ProjectOpened }, { error: JsonrpcErrorObject }>> {
		const changes = this.app.diskfiles.track_changes();
		this.#in_flight++;
		try {
			let result: Awaited<ReturnType<typeof this.app.api.project_open>>;
			try {
				result = await this.app.api.project_open(
					options?.focus?.length ? { path, focus: [...options.focus] } : { path }
				);
			} finally {
				changes.stop();
			}
			if (!result.ok) return result;

			const { project: json, focus, watch_status, files, refused, opened } = result.value;
			const covered = [json.root, ...json.focused];
			const { project } = this.#apply(json, covered, true);
			if (project) {
				if (focus !== null) project.last_focus = focus;
				// a newer state held may index less, and its own change fetches what it adds
				if (project.rev === json.rev) {
					this.#settle(json.root, covered, json.rev);
					project.watch_status = watch_status;
					const disknodes = decode_snapshot_files(files);
					if (options?.reconcile_files) {
						this.app.diskfiles.reconcile(disknodes, json.focused, { changes });
					} else {
						this.app.diskfiles.add_initial(disknodes, changes);
					}
				}
			}
			// its saved workspace resumed before the caller opens anything in it
			if (project) await this.app.workspaces.resumed(project.root);
			return {
				ok: true,
				value: { project: project ?? null, focus, opened, rev: json.rev, refused }
			};
		} finally {
			// on every exit, a throw included, so pending fetches always go out
			this.#in_flight--;
			this.#flush();
		}
	}

	/**
	 * Focuses `dir`, a present registry entry of the open project at `root`, on
	 * the backend (`repo_focus`) — its files are then indexed, as opening a
	 * path in it would — and applies the reply by the rev rule with the repo's
	 * files, never over what `filer_change` reported meanwhile. The reply covers
	 * the repo whole, so a file known under it that the reply lacks is removed,
	 * or flagged deleted when a draft or a tab keeps it (`Diskfiles.reconcile`).
	 * Its files are applied only when its state is the one held, as an open's are.
	 *
	 * @returns the project held, `null` when it's closed here meanwhile, or
	 * the RPC error
	 */
	async focus_repo(
		root: DiskfileDirectoryPath,
		dir: DiskfileDirectoryPath
	): Promise<Result<{ value: Project | null }, { error: JsonrpcErrorObject }>> {
		const changes = this.app.diskfiles.track_changes();
		this.#in_flight++;
		this.pending_repos.add(dir);
		try {
			let result: Awaited<ReturnType<typeof this.app.api.repo_focus>>;
			try {
				result = await this.app.api.repo_focus({ root, dir });
			} finally {
				changes.stop();
			}
			if (!result.ok) return result;
			const { project: json, watch_status, files } = result.value;
			const { project } = this.#apply(json, [dir], true);
			if (project?.rev === json.rev) {
				this.#settle(json.root, [dir], json.rev);
				project.watch_status = watch_status;
				this.app.diskfiles.reconcile(decode_snapshot_files(files), [dir], { changes });
			}
			return { ok: true, value: project ?? null };
		} finally {
			this.pending_repos.delete(dir);
			this.#in_flight--;
			this.#flush();
		}
	}

	/**
	 * Unfocuses `dir`, a registry entry of the open project at `root`, on the
	 * backend (`repo_unfocus`), and applies the reply by the rev rule — which
	 * releases the repo's files here (`Diskfiles.release_uncovered`): the
	 * index no longer covers them. A reply older than the state held changes
	 * nothing, so it can't drop a focus another client added since.
	 *
	 * @returns the project held, `null` when it's closed here meanwhile, or
	 * the RPC error
	 */
	async unfocus_repo(
		root: DiskfileDirectoryPath,
		dir: DiskfileDirectoryPath
	): Promise<Result<{ value: Project | null }, { error: JsonrpcErrorObject }>> {
		this.pending_repos.add(dir);
		try {
			const result = await this.app.api.repo_unfocus({ root, dir });
			if (!result.ok) return result;
			const { project } = this.#apply(result.value.project, [], true);
			this.#flush();
			return { ok: true, value: project ?? null };
		} finally {
			this.pending_repos.delete(dir);
		}
	}

	/**
	 * Removes a project here alone: the daemon isn't told
	 * (`Frontend.close_project` does that), and its files aren't released. When it
	 * was the active one, the first project left becomes active.
	 */
	remove(id: Uuid): void {
		const project = this.items.by_id.get(id);
		if (!project) return;
		// while the project is still the active one, so its workspace reads as shown
		this.app.workspaces.remove(project.root);
		this.items.remove(id);
		this.#focused_since.delete(project.root);
		this.#pending.delete(project.root);
		this.#pending_new.delete(project.root);
		this.app.diskfiles.handle_project_removed(project.root);
		if (id === this.active_id) {
			const next = this.items.by_id.values().next();
			this.active_id = next.value?.id ?? null;
		}
	}

	/**
	 * Reconciles the open projects with a session snapshot read at
	 * `projects_rev`. Each project it lists is applied by the rev rule
	 * (`ProjectRev`). A held project it doesn't list is removed when its state is
	 * no newer than the snapshot, unless `keep_unlisted` (after a restart the
	 * caller reopens them instead) or `keep_roots` keeps it. A held project newer
	 * than the snapshot is left as it is.
	 *
	 * @param projects - the snapshot's projects
	 * @param projects_rev - the snapshot's `projects_rev`
	 * @param options.keep_unlisted - keep the projects the snapshot doesn't list
	 * @param options.keep_roots - roots never removed or counted unlisted —
	 *   ones a reopen is in flight or pending for
	 */
	reconcile(
		projects: ReadonlyArray<ProjectInfoJson>,
		projects_rev: number,
		options?: { keep_unlisted?: boolean; keep_roots?: ReadonlySet<string> }
	): ProjectsReconciled {
		const listed: Set<string> = new Set();
		const refused: Array<DiskfileDirectoryPath> = [];
		for (const info of projects) {
			listed.add(info.root);
			if (!this.#apply(info, 'all', true).project) refused.push(info.root);
		}
		const unlisted: Array<DiskfileDirectoryPath> = [];
		const newer: Array<DiskfileDirectoryPath> = [];
		for (const project of [...this.items.values]) {
			if (project.rev > projects_rev) {
				newer.push(project.root);
				continue;
			}
			if (listed.has(project.root) || options?.keep_roots?.has(project.root)) continue;
			unlisted.push(project.root);
			if (!options?.keep_unlisted) this.remove(project.id);
		}
		this.#floor = Math.max(this.#floor, projects_rev);
		for (const [root, rev] of this.#closed) {
			if (rev <= this.#floor) this.#closed.delete(root);
		}
		// the snapshot's files cover what a state no newer than it needed
		for (const [root, dirs] of this.#pending) {
			if (newer.includes(root)) continue;
			for (const [dir, rev] of dirs) {
				if (rev <= projects_rev) dirs.delete(dir);
			}
			if (!dirs.has(root)) this.#pending_new.delete(root);
			if (dirs.size === 0) this.#pending.delete(root);
		}
		return { unlisted, newer, refused };
	}

	/**
	 * Forgets every rev held — each project's becomes unknown (`-1`), which
	 * any state from the daemon replaces — with the tombstones, the floor,
	 * and what's pending: a session snapshot from a restarted daemon
	 * (`Frontend.receive_session`) is the truth, whatever revs the last
	 * instance stamped.
	 */
	reset_revs(): void {
		for (const project of this.items.values) project.rev = -1;
		this.#closed.clear();
		this.#floor = -1;
		this.#focused_since.clear();
		this.#pending.clear();
		this.#pending_new.clear();
	}

	get_by_root(root: DiskfileDirectoryPath): Project | undefined {
		return this.items.by_optional('by_root', root);
	}

	/**
	 * Removes the project at `root` here, if one exists, leaving a tombstone
	 * at the rev held and releasing its files (`Diskfiles.release_uncovered`) —
	 * for a close the daemon can't stamp: its project isn't open there
	 * (`project_not_open`), or a reopen was refused or opened another project.
	 */
	remove_by_root(root: DiskfileDirectoryPath): void {
		const project = this.get_by_root(root);
		if (!project) return;
		this.#closed.set(root, Math.max(this.#closed.get(root) ?? -1, project.rev));
		this.#remove_closed(project);
	}

	/**
	 * Opens the project holding `path` (`open`) and makes it the active one, then
	 * opens the file at `path` in a tab of the active group. No tab opens for a
	 * path the index doesn't have, such as a directory, a file the index skips,
	 * or one not spelled as the index has it (`/dev/./x.ts`). The `path_open`
	 * intent's implementation.
	 *
	 * @returns the root the open landed in (`null` when the project was closed
	 * here meanwhile) and whether a file opened, or the RPC error
	 */
	async open_path(
		path: DiskfilePath
	): Promise<
		Result<
			{ value: { root: DiskfileDirectoryPath | null; file: boolean } },
			{ error: JsonrpcErrorObject }
		>
	> {
		// always opened, even under an open root: the path may focus another repo
		const result = await this.open(path);
		if (!result.ok) return result;
		const { project } = result.value;
		// `null` when it's closed already — a close this client applied after the open landed
		if (project) this.activate(project.id, { navigation: true });
		const root = project?.root ?? null;
		const file = this.app.diskfiles.open_path(path, { open_not_preview: true });
		return { ok: true, value: { root, file } };
	}

	/**
	 * Makes the open project at `root` the active one. The `project_activate`
	 * intent's implementation.
	 *
	 * @param options.navigation - a switch the browser's history keeps
	 *   (`Frontend.mark_location_push`)
	 * @returns whether a project with that root is open here
	 */
	activate_root(root: DiskfileDirectoryPath, options?: { navigation?: boolean }): boolean {
		const project = this.get_by_root(root);
		if (!project) return false;
		this.activate(project.id, options);
		return true;
	}

	/**
	 * Makes the open project `id` the active one. Does nothing when no project
	 * here has `id`.
	 *
	 * @param options.navigation - a switch the browser's history keeps: the
	 *   URL's `?project=` is pushed as a new entry
	 *   (`Frontend.mark_location_push`), not replaced in place
	 */
	activate(id: Uuid, options?: { navigation?: boolean }): void {
		if (!this.items.by_id.has(id) || id === this.active_id) return;
		this.active_id = id;
		if (options?.navigation) this.app.mark_location_push();
	}

	/**
	 * What the status bar says of the project the URL's `?project=` named
	 * and the window didn't switch to: refused, or, reached by back or
	 * forward, not open and offered for a reopen. It lasts until it's dismissed
	 * or the window's project changes.
	 */
	url_notice: ProjectUrlNotice | null = $state.raw(null);

	/**
	 * Whether the URL's project at load (`?project=`) has been applied — made
	 * active, opened first if it wasn't open, or refused — so the URL's
	 * location opens in its workspace, and nothing is written over the URL
	 * meanwhile. Each `LocationSync` mount unsettles it until the load's
	 * param is applied; with no sync mounted (tests) it stays settled.
	 */
	url_project_settled: boolean = $state.raw(true);

	/**
	 * Where the last open from the projects view or its `?open=` param
	 * landed and why, or why it failed.
	 */
	open_notice: ProjectOpenNotice | null = $state.raw(null);
}
