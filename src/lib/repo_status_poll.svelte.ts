/**
 * Polls `project_status` for one open registry or checkout project while
 * something shows it.
 *
 * Without a `key`, every poll stamps each of the project's present entries
 * daemon-side; with one, that entry alone is stamped, probed, swept, and
 * reported.
 *
 * Each poll answers at once with what the daemon knows and starts probes of
 * the stale entries (the daemon's `repo_status` module). A poll soon after
 * (`POLL_PROBING_MS`) picks up their results. The idle ones (`POLL_IDLE_MS`)
 * are what notice a commit or an edit, and what drive the daemon's slow sweep.
 * A view-scoped helper, not a cell: nothing persists it.
 *
 * @module
 */

import type { Result } from '@fuzdev/fuz_util/result.ts';
import { to_error_message } from '@fuzdev/fuz_util/error.ts';

import type {
	ProjectStatusInput,
	ProjectStatusOutput,
	RepoRelationJson,
	RepoStatusJson
} from './action_specs.ts';
import type { DiskfileDirectoryPath } from './diskfile_types.ts';
import type { ProjectKind } from './project_types.ts';

/** How soon to poll again while an entry is probing. */
export const POLL_PROBING_MS = 1000;

/** How soon to poll again when no entry is probing, or when the last poll failed. */
export const POLL_IDLE_MS = 4000;

/** The `project_status` call, as `app.api` makes it. */
export type FetchProjectStatus = (
	input: ProjectStatusInput
) => Promise<Result<{ value: ProjectStatusOutput }, { error: { message: string } }>>;

export interface RepoStatusPollOptions {
	root: DiskfileDirectoryPath;
	/** One entry alone, by key — what a view showing one repo polls; every entry without it. */
	key?: string;
	fetch_status: FetchProjectStatus;
}

/**
 * The statuses of one project's entries — a registry's, or a checkout's
 * one — kept fresh while started: stopped and started again as its view
 * hides and shows, keeping what it last read.
 */
export class RepoStatusPoll {
	readonly root: DiskfileDirectoryPath;
	readonly key: string | undefined;

	/**
	 * The latest status of each entry polled, by key (a registry's, or a checkout's
	 * root name). Refused entries are absent, and a failed poll keeps the last statuses.
	 */
	statuses: ReadonlyMap<string, RepoStatusJson> = $state.raw(new Map());

	/** Why the last poll failed, if it did. */
	error: string | null = $state.raw(null);

	readonly probing: boolean = $derived.by(() => {
		for (const status of this.statuses.values()) if (status.probing) return true;
		return false;
	});

	readonly #fetch_status: FetchProjectStatus;
	#timer: ReturnType<typeof setTimeout> | null = null;
	#running = false;
	/** Bumped by every `stop`, so a reply that lands after one is dropped. */
	#generation = 0;
	/** Each call's number, so a reply older than one applied is dropped. */
	#sent = 0;
	#applied = 0;

	constructor(options: RepoStatusPollOptions) {
		this.root = options.root;
		this.key = options.key;
		this.#fetch_status = options.fetch_status;
	}

	/** Start polling, now and then on the cadence; a no-op when running. */
	start(): void {
		if (this.#running) return;
		this.#running = true;
		void this.#poll(false);
	}

	/** Stop polling; a reply in flight is dropped. */
	stop(): void {
		this.#running = false;
		this.#generation++;
		if (this.#timer !== null) clearTimeout(this.#timer);
		this.#timer = null;
	}

	/** Ask the daemon to re-probe what this polls now, then keep polling. Does nothing while stopped. */
	refresh(): void {
		if (!this.#running) return;
		if (this.#timer !== null) clearTimeout(this.#timer);
		this.#timer = null;
		void this.#poll(true);
	}

	async #poll(refresh: boolean): Promise<void> {
		const generation = this.#generation;
		const seq = ++this.#sent;
		let ok = false;
		let error: string | null = null;
		let entries: Array<RepoStatusJson> | null = null;
		try {
			const input: ProjectStatusInput = { root: this.root };
			if (this.key !== undefined) input.key = this.key;
			if (refresh) input.refresh = true;
			const result = await this.#fetch_status(input);
			if (result.ok) {
				ok = true;
				entries = result.value.entries;
			} else {
				error = result.error.message;
			}
		} catch (e) {
			error = to_error_message(e);
		}
		// a stop since bumped the generation
		if (generation !== this.#generation) return;
		// a refresh's reply can land before the poll it overtook: the older one
		// neither applies nor schedules, the newer did both
		if (seq < this.#applied) return;
		this.#applied = seq;
		this.error = error;
		if (entries) this.statuses = new Map(entries.map((entry) => [entry.key, entry]));
		// a refresh may land while an earlier poll's timer is set: one timer only
		if (this.#timer !== null) clearTimeout(this.#timer);
		this.#timer = setTimeout(
			() => {
				this.#timer = null;
				void this.#poll(false);
			},
			// failing polls keep the idle pace, whatever the last statuses say
			ok && this.probing ? POLL_PROBING_MS : POLL_IDLE_MS
		);
	}
}

/**
 * What a followed branch's relation says beyond its counts, when anything —
 * `repos status`'s words, but for `untracked`, which here would read as
 * untracked files.
 */
const RELATION_LABELS: Partial<Record<RepoRelationJson['kind'], string>> = {
	gone: 'upstream gone',
	untracked: 'no upstream',
	unmapped: 'outside refspec',
	shallow: 'shallow, tips differ'
};

/**
 * Why `repos sync` would leave a repo to a person, by `needs_human` kind,
 * in `repos status`'s words as far as the kind alone says them (the wire
 * carries no URL or branch). `null` for a reason shown elsewhere: a detached
 * HEAD, by the line's `detached`, and not a repo, by the status's `state`.
 * `format_repo_status` drops a reason the line's other parts already say
 * (`is_said_already`).
 */
const NEEDS_HUMAN_LABELS: Record<string, string | null> = {
	not_a_repo: null,
	operation_in_progress: 'operation in progress in a worktree',
	unexpected_detached: null,
	origin_mismatch: 'origin mismatch',
	origin_not_https: 'origin not over HTTPS',
	fetch_url_mismatch: 'fetch URL mismatch',
	push_url_mismatch: 'push URL mismatch',
	worktree_unreadable: 'worktree unreadable',
	default_branch_missing: 'no local default branch',
	default_branch_no_upstream: 'default branch has no origin upstream',
	default_branch_gone: "default branch's upstream gone",
	checkout_unresolvable: 'checkout unresolvable',
	unlisted_git_dir: 'unlisted git dir',
	clone_shares_repo: 'same repo as another entry',
	cloned_unregistered: 'already cloned under another name'
};

/** A status's snake_case kind (`in_progress`, an unknown `needs_human`) as a person reads it. */
const format_status_kind = (kind: string): string => kind.replaceAll('_', ' ');

/**
 * A status's short summary for a listing, in `repos status`'s words: the
 * branch when it isn't the one followed, the operation in progress, the
 * uncommitted counts, the followed branch's distance from origin, stashes,
 * and why `repos sync` would leave it to a person.
 *
 * Empty when there's nothing to report, which only means a clean repo when
 * `state` is `ok`: a pending or missing one is empty too.
 */
export const format_repo_status = (status: RepoStatusJson): string => {
	const parts: Array<string> = [];
	// a reference following no branch (`on_branch` null) is left wherever it
	// is, detached included: nothing to say
	if (status.on_branch === false) {
		parts.push(status.detached ? 'detached' : `on ${status.branch}`);
	}
	if (status.in_progress) parts.push(`${format_status_kind(status.in_progress)} in progress`);
	const u = status.uncommitted;
	if (u.staged) parts.push(`${u.staged} staged`);
	if (u.unstaged) parts.push(`${u.unstaged} unstaged`);
	if (u.untracked) parts.push(`${u.untracked} untracked`);
	if (u.conflicted) parts.push(`${u.conflicted} conflicted`);
	const f = status.followed;
	if (f) {
		if (f.kind === 'diverged') parts.push(`diverged +${f.ahead} −${f.behind}`);
		else if (f.ahead) parts.push(`ahead ${f.ahead}`);
		else if (f.behind) parts.push(`behind ${f.behind}`);
		const kind_label = RELATION_LABELS[f.kind];
		if (kind_label) parts.push(kind_label);
	}
	if (status.stashes) parts.push(`stashes ${status.stashes}`);
	for (const kind of status.needs_human) {
		if (is_said_already(kind, status)) continue;
		const label = Object.hasOwn(NEEDS_HUMAN_LABELS, kind)
			? NEEDS_HUMAN_LABELS[kind]
			: format_status_kind(kind);
		if (label) parts.push(label);
	}
	return parts.join(', ');
};

/**
 * Whether the line's other parts already say what the `needs_human` `kind`
 * does: the followed branch's upstream gone or absent (its relation; a
 * third-party reference, whose branches aren't compared with origin, has only
 * the reason). The primary checkout's operation never arrives as a reason — the
 * daemon drops it for `in_progress` — so `operation_in_progress` is always a
 * linked worktree's.
 */
const is_said_already = (kind: string, status: RepoStatusJson): boolean => {
	switch (kind) {
		case 'default_branch_gone':
			return status.followed?.kind === 'gone';
		case 'default_branch_no_upstream':
			return status.followed?.kind === 'untracked';
		default:
			return false;
	}
};

/** What the status bar reads to pick a project's repo (`select_project_repo`). */
export interface ProjectRepoSelection {
	kind: ProjectKind;
	entries: ReadonlyArray<{ key: string; dir: DiskfileDirectoryPath }>;
	focused: ReadonlyArray<DiskfileDirectoryPath>;
	last_focus: DiskfileDirectoryPath | null;
}

/** Which of a project's repos the status bar shows (`select_project_repo`). */
export interface ProjectRepo {
	/** A registry entry's key; `null` for a checkout's one entry, which needs none. */
	key: string | null;
}

/**
 * The repo the status bar shows for a project: a checkout's one; a
 * registry's entry its last open focused while it's still focused, else its
 * first focused entry in registry order; `null` for a plain directory or a
 * registry focusing none — nothing to poll.
 */
export const select_project_repo = (project: ProjectRepoSelection): ProjectRepo | null => {
	switch (project.kind) {
		case 'git_repo':
			return { key: null };
		case 'registry': {
			const entry = select_registry_entry(project);
			return entry && { key: entry.key };
		}
		case 'plain_dir':
			return null;
	}
};

/** A registry's entry the status bar shows: its last open focused while still focused, else its first focused. */
const select_registry_entry = (
	project: ProjectRepoSelection
): { key: string; dir: DiskfileDirectoryPath } | null => {
	const focused = project.entries.filter((entry) => project.focused.includes(entry.dir));
	return focused.find((entry) => entry.dir === project.last_focus) ?? focused[0] ?? null;
};

/**
 * Where a new terminal starts for a project: a registry's repo the status
 * bar shows (`select_project_repo`), else the project's root — without the
 * directory's trailing slash, as a terminal's `cwd` takes it.
 */
export const to_project_terminal_cwd = (
	project: ProjectRepoSelection & { root: DiskfileDirectoryPath }
): string => {
	const dir = (project.kind === 'registry' && select_registry_entry(project)?.dir) || project.root;
	return dir.slice(0, -1) || '/';
};

/** `repo`'s status among `statuses`, once read. */
export const to_project_repo_status = (
	repo: ProjectRepo,
	statuses: ReadonlyMap<string, RepoStatusJson>
): RepoStatusJson | null =>
	(repo.key === null ? statuses.values().next().value : statuses.get(repo.key)) ?? null;

/** A repo status as the status bar prints it: the branch, then the rest. */
export interface StatusBarGitLabel {
	/** The branch, `detached`, or what stands in for it while there's none to read. */
	head: string;
	/**
	 * `format_repo_status`'s summary, less the branch the head already says — kept for a
	 * registry entry off its followed branch, where it says whose relation `followed` is.
	 */
	summary: string;
}

/** The status bar's label for `status` (`StatusBarGitLabel`). */
export const format_status_bar_git = (status: RepoStatusJson): StatusBarGitLabel => {
	switch (status.state) {
		case 'pending':
			return { head: '…', summary: '' };
		case 'missing':
			return { head: 'missing', summary: '' };
		case 'not_a_repo':
			return { head: 'not a repo', summary: '' };
		case 'failed':
			return { head: 'status failed', summary: '' };
		case 'ok':
			return {
				head: status.detached ? 'detached' : (status.branch ?? '…'),
				// the head says the branch, so the summary's "on <branch>" would repeat it — but off
				// a registry entry's followed branch, it's what says `followed` is that branch's, not
				// the head's, so it stays (detached, it would only repeat "detached")
				summary: format_repo_status(
					status.on_branch === false && !status.detached ? status : { ...status, on_branch: null }
				)
			};
	}
};
