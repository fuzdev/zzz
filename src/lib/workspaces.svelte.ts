import { SvelteMap } from 'svelte/reactivity';

import type { Frontend } from './frontend.svelte.ts';
import type { DiskfileDirectoryPath, DiskfilePath } from './diskfile_types.ts';
import type { EditorTabJson } from './editor_tab.svelte.ts';
import { Workspace, type WorkspaceJson } from './workspace.svelte.ts';
import {
	WORKSPACE_SNAPSHOT_VERSION,
	from_saved_workspace,
	to_workspace_json_without_shown_terminals,
	to_group_json_with_items,
	to_workspace_byte_length,
	to_workspace_data,
	to_workspace_fingerprint,
	to_workspace_snapshot
} from './workspace_snapshot.ts';
import { WORKSPACE_DATA_MAX_BYTES } from './action_specs.ts';

/** How long a workspace's changes settle before they're saved, in ms. */
export const WORKSPACE_SAVE_DEBOUNCE = 1000;

/**
 * Where a workspace's saved state stands:
 *
 * - `resuming` while its saved snapshot loads
 * - `resumed` once that's settled: the snapshot applied, none saved, one dropped
 *   as older or unparseable, or the workspace kept over it because it changed
 *   since an earlier load failed. A reopened project's is `resumed` at once if it was
 *   when the project closed. Only a resumed workspace is saved.
 * - `failed` when the load failed or a newer version saved the snapshot, so the
 *   workspace isn't saved over what it couldn't read
 */
export type WorkspaceResumeStatus = 'resuming' | 'resumed' | 'failed';

/**
 * The window's workspaces: one per open project, by root, and one for the
 * window with no project open. `active` is the active project's, so
 * switching project (`Projects.activate`) swaps the whole workspace.
 *
 * Each is saved for the account (`workspace_save`, debounced, the
 * `WorkspaceSync` component watching them) and resumed on the next load
 * (`workspace_load`) once persistence starts — when the first session
 * loads (`start_persistence`). A closed project's is kept as JSON in page
 * memory too, for a reopen before the next load.
 */
export class Workspaces {
	readonly app: Frontend;

	/** The window's workspace while no project is active. */
	readonly unscoped: Workspace;

	readonly #by_root: SvelteMap<DiskfileDirectoryPath, Workspace> = new SvelteMap();

	/**
	 * Closed projects' workspaces, by root, as JSON — their tabs holding
	 * nothing — restored when the project opens again (`add`).
	 */
	readonly #parked: Map<DiskfileDirectoryPath, WorkspaceJson> = new Map();

	/** Each workspace's saved state — see `WorkspaceResumeStatus`. */
	readonly #resume_status: SvelteMap<Workspace, WorkspaceResumeStatus> = new SvelteMap();

	/** Each resuming workspace's load, by workspace, settled once applied. */
	readonly #resumes: Map<Workspace, Promise<void>> = new Map();

	/** Whether the account's workspaces are loaded and saved — see `start_persistence`. */
	#persisting = false;

	/** Each workspace's last snapshot saved or resumed, as JSON text — a save that matches is skipped. */
	readonly #saved_text: Map<DiskfileDirectoryPath | null, string> = new Map();

	/** Each workspace's snapshot waiting out the debounce, by root, with its text. */
	readonly #pending: Map<
		DiskfileDirectoryPath | null,
		{ text: string; timeout: ReturnType<typeof setTimeout>; send: () => void }
	> = new Map();

	/** Each root's save in flight — the next waits for it, so saves commit in order. */
	readonly #sending: Map<DiskfileDirectoryPath | null, Promise<void>> = new Map();

	/**
	 * Closed projects' roots parked before their workspace resumed (a load
	 * failed, or still under way): a reopen loads the saved one rather than
	 * trusting the parked JSON over it.
	 */
	readonly #parked_unresumed: Set<DiskfileDirectoryPath> = new Set();

	/**
	 * Each workspace's fingerprint when its load failed
	 * (`to_workspace_fingerprint`, its tabs' caret and scroll left out) — a
	 * later retry applies the saved one only while it still matches, so
	 * nothing done meanwhile is replaced. Keyed by root, so it lasts across a
	 * close and reopen.
	 */
	readonly #failed_fingerprint: Map<DiskfileDirectoryPath | null, string> = new Map();

	/** Set by `dispose`: nothing more is sent or applied. */
	#disposed = false;

	/** The roots warned of as too large to save, each until a snapshot of it is sent. */
	readonly #too_large_warned: Set<DiskfileDirectoryPath | null> = new Set();

	/** Whether any workspace's saved snapshot is still loading — the URL waits for them (`LocationSync`). */
	readonly resuming: boolean = $derived.by(() => {
		for (const status of this.#resume_status.values()) if (status === 'resuming') return true;
		return false;
	});

	/** Every open workspace, `unscoped` first. */
	readonly all: ReadonlyArray<Workspace> = $derived.by(() => [
		this.unscoped,
		...this.#by_root.values()
	]);

	/**
	 * The open workspaces whose terminal tabs hold their terminals — `all`
	 * but `unscoped` while a project shows: the no-project window shows only
	 * with no project open, so its tabs are out of reach until then, like a
	 * parked workspace's (`EditorArea.terminal_ids`).
	 */
	readonly holding: ReadonlyArray<Workspace> = $derived.by(() =>
		this.active === this.unscoped ? this.all : this.all.filter((w) => w !== this.unscoped)
	);

	/** The active project's workspace, else `unscoped`. */
	readonly active: Workspace = $derived.by(() => {
		const project = this.app.projects.active;
		return (project && this.#by_root.get(project.root)) ?? this.unscoped;
	});

	constructor(app: Frontend) {
		this.app = app;
		this.unscoped = new Workspace({ app });
	}

	/**
	 * Follows a renamed file in the parked workspaces' tabs, so a reopen
	 * shows it at its new path — `EditorArea.move_path` covers the open ones.
	 */
	move_parked_path(from: DiskfilePath, to: DiskfilePath): void {
		const is_at = (tab: EditorTabJson, path: DiskfilePath): boolean =>
			tab.address.kind === 'file' && tab.address.path === path;
		this.#map_parked_items((items) => {
			if (!items.some((tab) => is_at(tab, from))) return null;
			// never two tabs on one address — as `EditorGroup.move_path`, the tab already there stays
			const taken = items.some((tab) => is_at(tab, to));
			return items.flatMap((tab) =>
				is_at(tab, from)
					? taken
						? []
						: [{ ...tab, address: { ...tab.address, path: to } }]
					: [tab]
			);
		});
	}

	/**
	 * Rewrites each parked group's tabs with `map` — `null` for a group it
	 * leaves alone — keeping the order, recent ids, selection, and preview
	 * consistent with the tabs left.
	 */
	#map_parked_items(map: (items: Array<EditorTabJson>) => Array<EditorTabJson> | null): void {
		for (const [root, json] of this.#parked) {
			let changed = false;
			const groups = json.groups.map((group) => {
				const items = map(group.items);
				if (!items) return group;
				changed = true;
				return to_group_json_with_items(group, items);
			});
			if (changed) this.#parked.set(root, { ...json, groups });
		}
	}

	get(root: DiskfileDirectoryPath): Workspace | undefined {
		return this.#by_root.get(root);
	}

	/**
	 * Makes the workspace of the project at `root` if it has none: the one
	 * parked when it closed (`remove`), its tabs holding their files again,
	 * else a new one taking the shown workspace's layout
	 * (`Workspace.copy_layout`), so a newly opened project looks like the
	 * window did.
	 */
	add(root: DiskfileDirectoryPath): Workspace {
		const existing = this.#by_root.get(root);
		if (existing) return existing;
		const parked = this.#parked.get(root);
		this.#parked.delete(root);
		const workspace = new Workspace({
			app: this.app,
			json: parked ? to_workspace_json_without_shown_terminals(this.app, parked, null) : { root }
		});
		if (!parked) workspace.copy_layout(this.active);
		this.#by_root.set(root, workspace);
		// a parked one that had resumed is newer than what's saved: it was saved as it parked
		const trusted = parked !== undefined && !this.#parked_unresumed.delete(root);
		if (this.#persisting) {
			if (trusted) this.#resume_status.set(workspace, 'resumed');
			else void this.#resume(workspace);
		}
		return workspace;
	}

	/**
	 * Parks the workspace of the project at `root`, closed here: kept as
	 * JSON for `add` to restore, its cells disposed, so its tabs let go of
	 * their files (a draft stays, dormant). When it's the shown one and the
	 * last, its layout goes to `unscoped`, so closing every project keeps the
	 * window as it was.
	 */
	remove(root: DiskfileDirectoryPath): void {
		const workspace = this.#by_root.get(root);
		if (!workspace) return;
		// before the delete, after which `active` falls back to `unscoped`
		const shown = this.active === workspace;
		this.#by_root.delete(root);
		if (shown && this.#by_root.size === 0) this.unscoped.copy_layout(workspace);
		// the shown tab's caret and scroll, which its view writes only as it hides — after this
		workspace.capture_views();
		this.#parked.set(root, workspace.to_json());
		// saved now, as it parks: the next load resumes it — unless it never resumed,
		// when what it holds isn't to be trusted over what's saved
		if (this.#resume_status.get(workspace) === 'resumed') {
			this.#parked_unresumed.delete(root);
			this.save(workspace);
			this.#send_pending(root);
		} else {
			this.#parked_unresumed.add(root);
		}
		this.#resume_status.delete(workspace);
		this.#resumes.delete(workspace);
		workspace.dispose();
	}

	/**
	 * Starts loading and saving the account's workspaces — at each session
	 * load, when the account is known. The first resumes every workspace
	 * open then (the window's, and each project's the session opened), and
	 * each made later as it's made; a later one (a reconnect's) retries the
	 * `failed` ones (`WorkspaceResumeStatus`).
	 */
	start_persistence(): void {
		const retry = this.#persisting;
		this.#persisting = true;
		for (const workspace of this.all) {
			if (!retry || this.#resume_status.get(workspace) === 'failed') void this.#resume(workspace);
		}
	}

	/**
	 * Drops the saves waiting out their debounce or queued behind one in
	 * flight, unsent, and any resume still loading, unapplied — the app is
	 * going away.
	 */
	dispose(): void {
		this.#disposed = true;
		for (const pending of this.#pending.values()) clearTimeout(pending.timeout);
		this.#pending.clear();
		this.#resume_status.clear();
		this.#resumes.clear();
		this.#failed_fingerprint.clear();
	}

	/**
	 * Where `workspace`'s saved state stands, `undefined` before persistence
	 * starts and once the workspace is closed.
	 */
	resume_status_of(workspace: Workspace): WorkspaceResumeStatus | undefined {
		return this.#resume_status.get(workspace);
	}

	/**
	 * Settles once the workspace of the project at `root` has resumed (or
	 * failed to) — at once when it isn't resuming, or there's none.
	 */
	resumed(root: DiskfileDirectoryPath): Promise<void> {
		const workspace = this.#by_root.get(root);
		return (workspace && this.#resumes.get(workspace)) ?? Promise.resolve();
	}

	/**
	 * Loads `workspace`'s saved snapshot and applies it, replacing what the
	 * workspace held. The workspace is kept as it is when nothing is applied —
	 * see `WorkspaceResumeStatus` for each case.
	 */
	#resume(workspace: Workspace): Promise<void> {
		const existing = this.#resumes.get(workspace);
		if (existing) return existing;
		this.#resume_status.set(workspace, 'resuming');
		const { root } = workspace;
		// a retry's: what the workspace held when its load failed
		const failed_fingerprint = this.#failed_fingerprint.get(root);
		const resume = (async () => {
			let status: WorkspaceResumeStatus = 'failed';
			try {
				const result = await this.app.api.workspace_load({ root });
				// closed meanwhile (its parked JSON is the one that counts), or the app gone
				if (this.#disposed || this.#resume_status.get(workspace) !== 'resuming') return;
				if (!result.ok) {
					console.error('[workspaces] failed to load the saved workspace:', root, result.error);
					return;
				}
				const { workspace: saved } = result.value;
				// a newer build's: kept as it is, not saved over
				if (saved && saved.version > WORKSPACE_SNAPSHOT_VERSION) {
					console.warn('[workspaces] a newer version saved this workspace, left unsaved:', {
						root,
						version: saved.version,
						current: WORKSPACE_SNAPSHOT_VERSION
					});
					return;
				}
				const json = saved && from_saved_workspace(this.app, saved);
				if (saved && !json) {
					console.warn("[workspaces] dropped a saved workspace this version can't read:", {
						root,
						version: saved.version,
						current: WORKSPACE_SNAPSHOT_VERSION
					});
				}
				const current = to_workspace_fingerprint(to_workspace_snapshot(this.app, workspace));
				if (failed_fingerprint !== undefined && current !== failed_fingerprint) {
					// changed since its load failed: the live one wins, saved over the saved one
					status = 'resumed';
					return;
				}
				// a terminal tab another workspace shows is dropped, and saved so — else it would stay
				// in both saved workspaces, the first to load taking it each reload
				const resumed =
					json && to_workspace_json_without_shown_terminals(this.app, json, workspace);
				if (resumed) workspace.set_json({ ...resumed, id: workspace.id, root });
				// what's saved now, so resuming doesn't save it straight back
				if (resumed === json) {
					this.#saved_text.set(
						root,
						to_workspace_data(to_workspace_snapshot(this.app, workspace)).text
					);
				}
				status = 'resumed';
			} catch (error) {
				console.error('[workspaces] failed to resume the saved workspace:', root, error);
			} finally {
				if (this.#resume_status.get(workspace) === 'resuming') {
					this.#resume_status.set(workspace, status);
					if (status === 'failed') {
						this.#failed_fingerprint.set(
							root,
							failed_fingerprint ??
								to_workspace_fingerprint(to_workspace_snapshot(this.app, workspace))
						);
					} else {
						this.#failed_fingerprint.delete(root);
					}
				}
				this.#resumes.delete(workspace);
			}
		})();
		this.#resumes.set(workspace, resume);
		return resume;
	}

	/**
	 * Saves `workspace` once its changes settle (`WORKSPACE_SAVE_DEBOUNCE`) —
	 * only a resumed one, and only when its snapshot moved from the last
	 * saved; one over `WORKSPACE_DATA_MAX_BYTES` isn't sent. Reads the
	 * workspace's state, so called in an effect it tracks every change.
	 */
	save(workspace: Workspace): void {
		if (this.#resume_status.get(workspace) !== 'resumed') return;
		const { root } = workspace;
		const { data, text } = to_workspace_data(to_workspace_snapshot(this.app, workspace));
		const pending = this.#pending.get(root);
		// the same snapshot already waiting: its debounce runs on
		if (pending?.text === text) return;
		if (pending) clearTimeout(pending.timeout);
		if (text === this.#saved_text.get(root)) {
			this.#pending.delete(root);
			return;
		}
		const send = (): void => {
			this.#pending.delete(root);
			if (to_workspace_byte_length(text) > WORKSPACE_DATA_MAX_BYTES) {
				if (!this.#too_large_warned.has(root)) {
					this.#too_large_warned.add(root);
					console.warn('[workspaces] the workspace is too large to save:', root);
				}
				return;
			}
			this.#too_large_warned.delete(root);
			this.#saved_text.set(root, text);
			// after the root's save in flight, so the later one commits last
			const previous = this.#sending.get(root) ?? Promise.resolve();
			const unsaved = (error: unknown): void => {
				// unsaved: the next change sends it again
				if (this.#saved_text.get(root) === text) this.#saved_text.delete(root);
				console.error('[workspaces] failed to save the workspace:', root, error);
			};
			const sending = previous
				.then(async () => {
					if (this.#disposed) return;
					const result = await this.app.api.workspace_save({
						root,
						version: WORKSPACE_SNAPSHOT_VERSION,
						data
					});
					if (!result.ok) unsaved(result.error);
				})
				// a root's chain never rejects, so a save queued behind this one still goes
				.catch(unsaved)
				.finally(() => {
					if (this.#sending.get(root) === sending) this.#sending.delete(root);
				});
			this.#sending.set(root, sending);
		};
		this.#pending.set(root, { text, timeout: setTimeout(send, WORKSPACE_SAVE_DEBOUNCE), send });
	}

	/**
	 * Sends every save waiting out its debounce now — as the page hides —
	 * after taking the shown tabs' caret and scroll, which their views write
	 * only as they hide, and saving every workspace again, so one whose last
	 * send failed goes too.
	 */
	flush(): void {
		this.active.capture_views();
		for (const workspace of this.all) this.save(workspace);
		for (const root of [...this.#pending.keys()]) this.#send_pending(root);
	}

	#send_pending(root: DiskfileDirectoryPath | null): void {
		const pending = this.#pending.get(root);
		if (!pending) return;
		clearTimeout(pending.timeout);
		pending.send();
	}
}
