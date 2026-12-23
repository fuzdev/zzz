import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { to_error_message } from '@fuzdev/fuz_util/error.ts';
import type { Result } from '@fuzdev/fuz_util/result.ts';
import { clamp } from '@fuzdev/fuz_util/maths.ts';

import type { Frontend } from './frontend.svelte.ts';
import { DiskfilePath, type DiskfileDirectoryPath } from './diskfile_types.ts';
import {
	normalize_path,
	parse_diskfile_rename_name,
	parse_new_diskfile_name,
	to_file_directories,
	to_home_path,
	to_innermost_root,
	to_relative_path,
	to_unindexed_reason
} from './diskfile_helpers.ts';
import { to_file_tab_address } from './tab_address.ts';

/**
 * The file tree as the explorer's tree mode shows it: the expanded folders,
 * the active row the keyboard moves, the inline create or rename in progress,
 * and the visible rows derived from them. The expanded folders, the collapsed roots, and the
 * active row are kept on the window's `Workspace`, so they outlive a switch to the list and back,
 * and each project has its own.
 *
 * The rows come from `DiskfileIndex.tree_index`, kept in step as files come and go,
 * and only expanded folders are walked: deriving the rows costs what they show,
 * never the size of the index.
 *
 * @module
 */

/**
 * The most files below a folder that "expand all below" opens without asking
 * first. Expanding shows every file below, and a file added to or removed from
 * the index, under any folder, rederives all the visible rows. So a burst of
 * them, such as a build's output, pays for the whole subtree each time. A
 * judgment, not a measurement: a couple thousand rows is past what a person
 * scrolls through.
 */
export const EXPAND_ALL_BELOW_CONFIRM_FILE_COUNT = 2000;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Compares names the way a file explorer sorts them: case-insensitive and
 * numeric-aware (`file9` before `file10`), with a plain code-unit comparison
 * breaking ties so the order is total and stable.
 */
export const compare_natural = (a: string, b: string): number =>
	collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/**
 * A folder's children, by full path: folders (each with a trailing `/`), then
 * files, each sorted by name.
 */
export interface DiskfileTreeChildren {
	readonly dirs: ReadonlyArray<string>;
	readonly files: ReadonlyArray<string>;
}

const EMPTY_CHILDREN: DiskfileTreeChildren = { dirs: [], files: [] };

/**
 * Sorts the children of folder `dir` by name with `compare_natural`.
 *
 * @param dir - the folder, with a trailing `/`
 * @param dirs - its child folders, each with a trailing `/`
 */
export const sort_diskfile_tree_children = (
	dir: string,
	dirs: Iterable<string>,
	files: Iterable<string>
): DiskfileTreeChildren => {
	const start = dir.length;
	return {
		dirs: Array.from(dirs).sort((a, b) => compare_natural(a.slice(start, -1), b.slice(start, -1))),
		files: Array.from(files).sort((a, b) => compare_natural(a.slice(start), b.slice(start)))
	};
};

interface DiskfileTreeIndexEntry {
	/** Child folders, each with how many of the files counted here pass through it. */
	readonly dirs: Map<string, number>;
	readonly files: Set<string>;
	/** Cleared when a child folder or file is added or removed, not when a folder's count changes. */
	sorted: DiskfileTreeChildren | null;
}

/**
 * Each folder's direct children, kept in step one file at a time — a file
 * adds itself to its parent and links each folder to the next one up, the
 * way `to_file_directories` lists them, so an add or remove costs the file's
 * depth, never the size of the index. Links are counted, so a folder is in it
 * while any file is under it.
 *
 * `DiskfileIndex` feeds it the files on disk, each linked up to `/`, so a root
 * nested in another is a folder there too.
 *
 * Its maps aren't reactive: `add_file` and `remove_file` bump `version`, which
 * every read tracks, so a file coming or going anywhere reruns every reader. A
 * file's size or times changing doesn't.
 */
export class DiskfileTreeIndex {
	/** Bumped by every change. */
	version: number = $state.raw(0);

	readonly #entries: Map<string, DiskfileTreeIndexEntry> = new Map();

	/** Makes the calling reader depend on every change — the entries themselves aren't reactive. */
	#track(): number {
		return this.version;
	}

	/**
	 * Counts the file at `path` under its folders. It must not be counted
	 * already, or the folders above its parent count it twice.
	 *
	 * @param dirs - its folders, innermost first, as `to_file_directories` gives them
	 */
	add_file(path: string, dirs: ReadonlyArray<string>): void {
		let child = path;
		for (let i = 0; i < dirs.length; i++) {
			const dir = dirs[i]!;
			let entry = this.#entries.get(dir);
			if (!entry) {
				entry = { dirs: new Map(), files: new Set(), sorted: null };
				this.#entries.set(dir, entry);
			}
			if (i === 0) {
				entry.files.add(child);
				entry.sorted = null;
			} else {
				const count = entry.dirs.get(child) ?? 0;
				entry.dirs.set(child, count + 1);
				if (count === 0) entry.sorted = null;
			}
			child = dir;
		}
		this.version++;
	}

	/**
	 * Uncounts the file at `path` — `dirs` must be what it was added with.
	 *
	 * @param dirs - its folders, innermost first, as `to_file_directories` gives them
	 */
	remove_file(path: string, dirs: ReadonlyArray<string>): void {
		let child = path;
		for (let i = 0; i < dirs.length; i++) {
			const dir = dirs[i]!;
			const entry = this.#entries.get(dir);
			if (entry) {
				if (i === 0) {
					entry.files.delete(child);
					entry.sorted = null;
				} else {
					const count = (entry.dirs.get(child) ?? 0) - 1;
					if (count > 0) {
						entry.dirs.set(child, count);
					} else {
						entry.dirs.delete(child);
						entry.sorted = null;
					}
				}
				if (entry.files.size === 0 && entry.dirs.size === 0) this.#entries.delete(dir);
			}
			child = dir;
		}
		this.version++;
	}

	/** The children of folder `dir`, sorted — empty when no file is under it. */
	get_children(dir: string): DiskfileTreeChildren {
		this.#track();
		const entry = this.#entries.get(dir);
		if (!entry) return EMPTY_CHILDREN;
		return (entry.sorted ??= sort_diskfile_tree_children(dir, entry.dirs.keys(), entry.files));
	}

	/**
	 * How many files are below folder `dir`, at any depth — read off the
	 * counted links, so it costs `dir`'s children, not its subtree. Includes a
	 * nested root's files inside a folder the rows never show, so "expand all
	 * below" can ask when it needn't.
	 */
	count_files_below(dir: string): number {
		this.#track();
		const entry = this.#entries.get(dir);
		if (!entry) return 0;
		let count = entry.files.size;
		for (const n of entry.dirs.values()) count += n;
		return count;
	}

	/**
	 * The one child of folder `dir` when it holds a single folder and no files —
	 * the chain compact folders collapse into one row — else `null`.
	 */
	get_only_child_dir(dir: string): string | null {
		this.#track();
		const entry = this.#entries.get(dir);
		if (!entry || entry.files.size > 0 || entry.dirs.size !== 1) return null;
		return entry.dirs.keys().next().value!;
	}
}

interface DiskfileTreeRowBase {
	/**
	 * Unique among the rows: the root and the path, since overlapping roots
	 * can show one path under each (see `to_diskfile_tree_row_key`).
	 */
	readonly key: string;
	/** The root the row is shown under. */
	readonly root: string;
	/** The file's path, or the folder's with a trailing `/` — a compact row's innermost one. */
	readonly path: string;
	/**
	 * The name shown: relative to the parent row, `a/b/c` for compact folders. A
	 * root's is what `DiskfileTreeSource.to_root_label` prints.
	 */
	readonly label: string;
	/** `0` for a root — `aria-level` is one more. */
	readonly depth: number;
	/**
	 * How many siblings the row is among, itself included, for `aria-setsize`. An
	 * inline create's input isn't counted (`DiskfileTreeCreateRow`).
	 */
	readonly setsize: number;
	/** The row's 1-based position among them, for `aria-posinset`. */
	readonly posinset: number;
	/** The parent row's `key`, `null` for a root. */
	readonly parent_key: string | null;
}

export interface DiskfileTreeDirRow extends DiskfileTreeRowBase {
	readonly kind: 'root' | 'dir';
	/**
	 * The folders the row shows, outermost first: one for a root or a plain
	 * folder, the whole chain for a compact row (`path` is the last).
	 */
	readonly chain: ReadonlyArray<string>;
	/**
	 * Whether the row is expanded: a root unless collapsed, a folder row when
	 * every folder in its chain is — see `DiskfileTreeState.set_expanded`.
	 */
	readonly expanded: boolean;
}

export interface DiskfileTreeFileRow extends DiskfileTreeRowBase {
	readonly kind: 'file';
}

/**
 * A repo of a registry project that isn't focused: a lazy folder row, shown
 * from the project's entries. It has no rows under it, even when a file there
 * is kept for a draft or a tab. Expanding it focuses it
 * (`DiskfileTreeState.focus_repo`), and it then shows as a folder row. `path`
 * is the repo's dir.
 */
export interface DiskfileTreeUnfocusedRow extends DiskfileTreeRowBase {
	readonly kind: 'unfocused';
	/** The registry project's root. */
	readonly project_root: string;
}

/**
 * The inline input naming a new file or folder (`DiskfileTreeState.naming`
 * holding a `DiskfileTreeCreate`), shown as the first child of the folder it
 * creates in. Not a file-system row: its `label` is empty, its `path` is the
 * folder's, and it isn't counted among its siblings (`setsize` and
 * `posinset` are `0`, not rendered).
 */
export interface DiskfileTreeCreateRow extends DiskfileTreeRowBase {
	readonly kind: 'create';
	readonly parent_key: string;
	readonly create_kind: DiskfileCreateKind;
}

/**
 * The inline input renaming a file (`DiskfileTreeState.naming` holding a
 * `DiskfileTreeRename`), in place of the file's row: the same `key`,
 * `path`, `label`, and position among its siblings.
 */
export interface DiskfileTreeRenameRow extends DiskfileTreeRowBase {
	readonly kind: 'rename';
}

/** One visible row of the file tree. */
export type DiskfileTreeRow =
	| DiskfileTreeDirRow
	| DiskfileTreeFileRow
	| DiskfileTreeUnfocusedRow
	| DiskfileTreeCreateRow
	| DiskfileTreeRenameRow;

/** A row of the tree's inline input, which the keyboard passes over. */
export type DiskfileTreeNamingRow = DiskfileTreeCreateRow | DiskfileTreeRenameRow;

/** Whether `row` is the inline input's row (`DiskfileTreeNamingRow`). */
export const is_diskfile_tree_naming_row = (
	row: DiskfileTreeRow | undefined
): row is DiskfileTreeNamingRow => row?.kind === 'create' || row?.kind === 'rename';

/** A folder that's a repo of an open registry project — see `DiskfileTreeSource.get_repo`. */
export interface DiskfileTreeRepo {
	/** The registry project's root. */
	readonly project_root: string;
	/** Whether the project focuses it — if not, it shows as a `DiskfileTreeUnfocusedRow`. */
	readonly focused: boolean;
}

/** What an inline create makes. */
export type DiskfileCreateKind = 'file' | 'folder';

/**
 * A name being typed in the tree's inline input, for a create or a rename —
 * see `DiskfileTreeState.naming`. The name lives here, not in the input, so
 * it survives the input's row scrolling out of the tree's window and back.
 */
export abstract class DiskfileTreeNaming {
	readonly root: string;
	name: string = $state.raw('');
	/** Why the last attempt was refused or failed. */
	error: string | null = $state.raw(null);
	/** Whether the create or rename is in flight. */
	pending: boolean = $state.raw(false);
	/**
	 * Whether the input takes the focus from wherever it is when it mounts: true
	 * until its first mount. A remount after scrolling takes it only when nothing
	 * else has it. Not reactive.
	 */
	focus_pending: boolean = true;
	/**
	 * Whether its input is mounted to show `error` — not while its row is
	 * scrolled out of the tree's window. Not reactive.
	 */
	mounted: boolean = false;

	constructor(root: string, name: string) {
		this.root = root;
		this.name = name;
	}

	/** Parses `name` as the commit would: the name to use, or why it's refused. */
	abstract parse(): Result<{ value: string }, { message: string }>;
}

/** An inline create in progress: where, what, and the name being typed. */
export class DiskfileTreeCreate extends DiskfileTreeNaming {
	readonly kind = 'create';
	/** The folder it creates in, with a trailing `/`. */
	readonly dir: string;
	readonly create_kind: DiskfileCreateKind;

	constructor(root: string, dir: string, create_kind: DiskfileCreateKind) {
		super(root, '');
		this.dir = dir;
		this.create_kind = create_kind;
	}

	parse(): Result<{ value: string }, { message: string }> {
		return parse_new_diskfile_name(this.name, this.create_kind);
	}
}

/**
 * An inline rename in progress: the file, under the root whose row shows it,
 * and its new name being typed, starting as its current one.
 */
export class DiskfileTreeRename extends DiskfileTreeNaming {
	readonly kind = 'rename';
	readonly path: DiskfilePath;
	/** The file's name as it was when the rename started. */
	readonly current: string;

	constructor(root: string, path: DiskfilePath) {
		const current = path.slice(path.lastIndexOf('/') + 1);
		super(root, current);
		this.path = path;
		this.current = current;
	}

	parse(): Result<{ value: string }, { message: string }> {
		return parse_diskfile_rename_name(this.name);
	}
}

/** What `to_diskfile_tree_rows` reads the tree through. */
export interface DiskfileTreeSource {
	/** The children of folder `dir`, sorted. */
	get_children: (dir: string) => DiskfileTreeChildren;
	/** The one child folder of `dir` when it holds nothing else, else `null`. */
	get_only_child_dir: (dir: string) => string | null;
	/**
	 * Whether the root or folder at `path` is expanded — a compact row shows
	 * its children only when every folder in its chain is.
	 */
	is_expanded: (path: string, kind: 'root' | 'dir') => boolean;
	/**
	 * Whether the folder `child` is one the file index never enters from the
	 * root around it, so it isn't shown there.
	 */
	is_ignored_dir: (child: string) => boolean;
	/**
	 * The registry repo whose checkout `dir` is, if any. A repo's folder never
	 * joins a compact row, so its row is always its own, and an unfocused one
	 * shows as a lazy row with no children.
	 */
	get_repo: (dir: string) => DiskfileTreeRepo | null;
	/** What a root's row prints — the root's path when absent. */
	to_root_label?: (root: string) => string;
}

/** The `key` of the row for `path` under `root` — NUL can't appear in a path. */
export const to_diskfile_tree_row_key = (root: string, path: string): string => `${root}\0${path}`;

/**
 * The `key` of the inline create row in folder `dir` under `root`: the
 * folder row's key and a suffix no path holds. Made active, a missing one
 * falls back to its folder (see `DiskfileTreeState.active_index`).
 */
export const to_diskfile_tree_create_key = (root: string, dir: string): string =>
	`${to_diskfile_tree_row_key(root, dir)}\0create`;

/**
 * Flattens the tree into its visible rows, in display order: each root (once,
 * however often `roots` lists it), then — while it's expanded — its folders
 * and files, depth first, folders before files. A chain of folders that each
 * hold only the next one shows as one row labeled `a/b/c`. Walks only
 * expanded folders.
 *
 * A folder the file index never enters from the root around it (the source's
 * `is_ignored_dir`) isn't shown under that root. A root at or inside such a
 * folder, say the app directory inside a project, shows as its own root. A
 * registry's repos show as `DiskfileTreeSource.get_repo` says.
 *
 * @param roots - the indexed roots, each with a trailing `/`
 */
export const to_diskfile_tree_rows = (
	roots: ReadonlyArray<string>,
	source: DiskfileTreeSource
): Array<DiskfileTreeRow> => {
	const rows: Array<DiskfileTreeRow> = [];
	const unique_roots = Array.from(new Set(roots));
	for (let i = 0; i < unique_roots.length; i++) {
		const root = unique_roots[i]!;
		const key = to_diskfile_tree_row_key(root, root);
		const expanded = source.is_expanded(root, 'root');
		rows.push({
			kind: 'root',
			key,
			root,
			path: root,
			label: source.to_root_label?.(root) ?? root,
			depth: 0,
			setsize: unique_roots.length,
			posinset: i + 1,
			parent_key: null,
			chain: [root],
			expanded
		});
		if (expanded) push_children(rows, source, root, root, key, 1);
	}
	return rows;
};

const push_children = (
	rows: Array<DiskfileTreeRow>,
	source: DiskfileTreeSource,
	root: string,
	dir: string,
	parent_key: string,
	depth: number
): void => {
	const children = source.get_children(dir);
	const dirs = children.dirs.filter((child) => !source.is_ignored_dir(child));
	const { files } = children;
	const setsize = dirs.length + files.length;
	let posinset = 0;
	for (const child of dirs) {
		let path = child;
		let label = child.slice(dir.length, -1);
		const repo = source.get_repo(child);
		if (repo && !repo.focused) {
			rows.push({
				kind: 'unfocused',
				key: to_diskfile_tree_row_key(root, child),
				root,
				path: child,
				label,
				depth,
				setsize,
				posinset: ++posinset,
				parent_key,
				project_root: repo.project_root
			});
			continue;
		}
		const chain = [child];
		for (
			let only = repo ? null : source.get_only_child_dir(path);
			only && !source.is_ignored_dir(only) && !source.get_repo(only);
			only = source.get_only_child_dir(path)
		) {
			label += '/' + only.slice(path.length, -1);
			path = only;
			chain.push(only);
		}
		const key = to_diskfile_tree_row_key(root, path);
		const expanded = chain.every((folder) => source.is_expanded(folder, 'dir'));
		rows.push({
			kind: 'dir',
			key,
			root,
			path,
			label,
			depth,
			setsize,
			posinset: ++posinset,
			parent_key,
			chain,
			expanded
		});
		if (expanded) push_children(rows, source, root, path, key, depth + 1);
	}
	for (const path of files) {
		rows.push({
			kind: 'file',
			key: to_diskfile_tree_row_key(root, path),
			root,
			path,
			label: path.slice(dir.length),
			depth,
			setsize,
			posinset: ++posinset,
			parent_key
		});
	}
};

export interface DiskfileTreeStateOptions {
	app: Frontend;
}

/** The explorer tree's expansion, as `DiskfileTreeState.collapse_all` keeps it for `expand_all`. */
export interface DiskfileTreeExpansion {
	/** The expanded folders — `DiskfileTreeState.expanded`'s paths. */
	readonly expanded: ReadonlyArray<string>;
	/** The collapsed roots — `DiskfileTreeState.collapsed_roots`'s paths. */
	readonly collapsed_roots: ReadonlyArray<string>;
}

/** What `DiskfileTreeState` adds to a folder's children in the index — see `#extra`. */
interface DiskfileTreeExtraEntry {
	readonly dirs: Set<string>;
	readonly files: Array<string>;
}

export class DiskfileTreeState {
	readonly app: Frontend;

	/**
	 * The expanded folders, by path with a trailing `/` — for a compact row
	 * opened as one, every folder in its chain (see `set_expanded`). A root's
	 * own row doesn't use it; see `collapsed_roots`. Kept on the window's
	 * `Workspace` (`tree_expanded`), so each project has its own.
	 */
	get expanded(): SvelteSet<string> {
		return this.app.workspace.tree_expanded;
	}

	/**
	 * The collapsed roots, by path. A root not in it is expanded. Kept on the
	 * window's `Workspace` (`tree_collapsed_roots`).
	 */
	get collapsed_roots(): SvelteSet<string> {
		return this.app.workspace.tree_collapsed_roots;
	}

	/** The `key` of the row the keyboard acts on — see `active_row`. The workspace's. */
	get active_key(): string | null {
		return this.app.workspace.tree_active_key;
	}
	set active_key(value: string | null) {
		this.app.workspace.tree_active_key = value;
	}

	/**
	 * Follows a renamed file: when its row is the active one (under any root),
	 * the active row is its new path's, so the keyboard stays on it rather
	 * than falling back to the folder.
	 *
	 * @mutates this.active_key
	 */
	// TODO acts on the shown workspace's tree alone — a rename landing after a project switch leaves the other's active row on the old path (persistence)
	move_path(from: string, to: string): void {
		const { active_key } = this;
		if (active_key === null) return;
		const separator = active_key.indexOf('\0');
		if (active_key.slice(separator + 1) !== from) return;
		this.active_key = to_diskfile_tree_row_key(active_key.slice(0, separator), to);
	}

	/**
	 * Bumped when the active row should scroll into view: by keyboard moves,
	 * `reveal`, the inline input's start and failure, and the active row's repo
	 * getting focused (`focus_repo`). A click that opens a file or toggles a
	 * folder doesn't bump it, so the tree stays where the user scrolled it.
	 */
	scroll_request: number = $state.raw(0);

	/**
	 * The folders created here this page load (`commit_naming`), each with a
	 * trailing `/`. The index lists files only, so an empty folder exists for
	 * the tree only through this; it lasts until a reload, and a folder later
	 * deleted by another program stays until then too.
	 */
	readonly created_dirs: SvelteSet<string> = new SvelteSet();

	/**
	 * The inline create or rename in progress, if any — see `start_create`
	 * and `start_rename`. One at a time: starting either replaces the other.
	 */
	naming: DiskfileTreeCreate | DiskfileTreeRename | null = $state.raw(null);

	/**
	 * A note on the last inline create or rename — what it made won't show,
	 * the file index skipping it (`Diskfiles.to_unindexed`), or it failed with
	 * no input to show why (`commit_naming`) — or on a repo focus or unfocus
	 * that failed (`focus_repo`, `unfocus_repo`). Cleared by the next create,
	 * rename, focus, or unfocus, and by the tree on the next key or the
	 * note's dismiss button.
	 */
	notice: string | null = $state.raw(null);

	/**
	 * What the tree shows that `DiskfileIndex.tree_index` lacks, merged into the
	 * children it lists: files deleted on disk or out of the index but kept for
	 * a draft or a tab (`Diskfiles.listed_unindexed`), the folders in `created_dirs`, and the
	 * open registries' repos (`Projects.repos` — the index may hold no file of
	 * one), with their folders up to `/` like the index's. A few, or a
	 * registry's entries, so it's rebuilt whole.
	 */
	readonly #extra: Map<string, DiskfileTreeExtraEntry> = $derived.by(() => {
		const extra: Map<string, DiskfileTreeExtraEntry> = new Map();
		const link = (path: string, is_dir: boolean): void => {
			let child = path;
			const dirs = to_file_directories(is_dir ? path.slice(0, -1) : path, '/');
			for (let i = 0; i < dirs.length; i++) {
				const dir = dirs[i]!;
				let entry = extra.get(dir);
				if (!entry) {
					entry = { dirs: new Set(), files: [] };
					extra.set(dir, entry);
				}
				if (i === 0 && !is_dir) {
					entry.files.push(child);
				} else {
					entry.dirs.add(child);
				}
				child = dir;
			}
		};
		for (const diskfile of this.app.diskfiles.listed_unindexed) link(diskfile.path, false);
		for (const dir of this.created_dirs) link(dir, true);
		for (const dir of this.app.projects.repos.keys()) link(dir, true);
		return extra;
	});

	readonly #source: DiskfileTreeSource = {
		get_children: (dir) => this.get_children(dir),
		get_only_child_dir: (dir) => {
			if (!this.#extra.has(dir)) return this.app.diskfiles.index.tree_index.get_only_child_dir(dir);
			const { dirs, files } = this.get_children(dir);
			return files.length === 0 && dirs.length === 1 ? dirs[0]! : null;
		},
		is_expanded: (path, kind) =>
			kind === 'root' ? !this.collapsed_roots.has(path) : this.expanded.has(path),
		// skipped by every root whose filer would hold it (`Diskfiles.to_unindexed`), or the
		// app directory, by its path, which only another root's walk can reach
		is_ignored_dir: (child) =>
			child === this.app.zzz_dir || this.app.diskfiles.to_unindexed(child) !== null,
		get_repo: (dir) => {
			const project = this.app.projects.repos.get(dir);
			return project
				? {
						project_root: project.root,
						focused: project.focused.includes(dir as DiskfileDirectoryPath)
					}
				: null;
		},
		// a folder's path, as the explorer prints one, ends in `/` — `to_home_path` drops it
		to_root_label: (root) => to_home_path(root, this.app.home_dir) + '/'
	};

	/**
	 * The visible rows, in display order — see `to_diskfile_tree_rows` — with
	 * `naming`'s input: a create's as the first child of its folder while
	 * that's shown and expanded, a rename's in place of its file's row while
	 * that's shown.
	 */
	readonly rows: Array<DiskfileTreeRow> = $derived.by(() => {
		const rows = to_diskfile_tree_rows(this.app.diskfiles.explorer_roots, this.#source);
		const { naming } = this;
		if (naming?.kind === 'create') {
			const parent_key = to_diskfile_tree_row_key(naming.root, naming.dir);
			const index = rows.findIndex((row) => row.key === parent_key);
			const parent = rows[index];
			if (parent && (parent.kind === 'root' || parent.kind === 'dir') && parent.expanded) {
				rows.splice(index + 1, 0, {
					kind: 'create',
					key: to_diskfile_tree_create_key(naming.root, naming.dir),
					root: naming.root,
					path: naming.dir,
					label: '',
					depth: parent.depth + 1,
					setsize: 0,
					posinset: 0,
					parent_key,
					create_kind: naming.create_kind
				});
			}
		} else if (naming) {
			const key = to_diskfile_tree_row_key(naming.root, naming.path);
			const index = rows.findIndex((row) => row.key === key);
			const row = rows[index];
			if (row?.kind === 'file') rows[index] = { ...row, kind: 'rename' };
		}
		return rows;
	});

	/** The index of `naming`'s input row in `rows`, `-1` when none shows. */
	readonly naming_index: number = $derived(
		this.naming ? this.rows.findIndex((row) => is_diskfile_tree_naming_row(row)) : -1
	);

	/**
	 * The index of `active_row` in `rows`, `-1` when there's none. When the
	 * active row is hidden — its folder collapsed, its file deleted, or its
	 * repo unfocused — it's the deepest visible row that holds its path, as in
	 * VS Code, so the keyboard picks up there and not at the top.
	 */
	readonly active_index: number = $derived.by(() => {
		const { active_key, rows } = this;
		if (active_key === null) return -1;
		const index = rows.findIndex((row) => row.key === active_key);
		if (index !== -1) return index;
		const separator = active_key.indexOf('\0');
		const root = active_key.slice(0, separator);
		const path = active_key.slice(separator + 1);
		// the rows holding `path` are all its ancestors, in order, so the last is the deepest
		let found = -1;
		for (let i = 0; i < rows.length; i++) {
			const row = rows[i]!;
			if (row.root !== root) continue;
			if (row.kind === 'root' || row.kind === 'dir') {
				if (path.startsWith(row.chain[0]!)) found = i;
			} else if (row.kind === 'unfocused') {
				if (path.startsWith(row.path)) found = i;
			}
		}
		return found;
	});

	/** The row the keyboard acts on, if any — see `active_index`. */
	readonly active_row: DiskfileTreeRow | undefined = $derived(
		this.active_index === -1 ? undefined : this.rows[this.active_index]
	);

	constructor(options: DiskfileTreeStateOptions) {
		this.app = options.app;
	}

	/**
	 * The children of folder `dir`, sorted: the index's, and what the index lacks.
	 * That's the files kept off it for a draft or a tab, the folders in
	 * `created_dirs`, and the open registries' repos, with the folders holding them.
	 */
	get_children(dir: string): DiskfileTreeChildren {
		const children = this.app.diskfiles.index.tree_index.get_children(dir);
		const extra = this.#extra.get(dir);
		if (!extra) return children;
		return sort_diskfile_tree_children(dir, new Set([...children.dirs, ...extra.dirs]), [
			...children.files,
			...extra.files
		]);
	}

	/**
	 * Expands or collapses a root or folder row. A compact row expands or
	 * collapses every folder in its chain, and shows expanded only when every
	 * one is in `expanded`. So as files come and go, a row stays open when its
	 * chain splits (`a/b/c` becomes `a/b` over `c`, when `a/b` gains a file), and
	 * shows collapsed when it takes in a collapsed folder (`x` becomes `x/a/b`,
	 * when `a/b` becomes all `x` holds).
	 *
	 * Collapsing a row leaves the folders below it in `expanded`, as VS Code
	 * does, so they show open when it's expanded again. `collapse_below` closes
	 * them too.
	 */
	set_expanded(row: DiskfileTreeDirRow, expanded: boolean): void {
		if (row.kind === 'root') {
			if (expanded) {
				this.collapsed_roots.delete(row.path);
			} else {
				this.collapsed_roots.add(row.path);
			}
			return;
		}
		for (const folder of row.chain) {
			if (expanded) {
				this.expanded.add(folder);
			} else {
				this.expanded.delete(folder);
			}
		}
	}

	toggle(row: DiskfileTreeDirRow): void {
		this.set_expanded(row, !row.expanded);
	}

	/** Whether any root or folder row is expanded. */
	readonly has_expanded: boolean = $derived(
		this.rows.some((row) => (row.kind === 'root' || row.kind === 'dir') && row.expanded)
	);

	/**
	 * Collapses every folder and root, keeping what it closed for
	 * `expand_all`. A hidden active row then acts from its root (see
	 * `active_index`).
	 *
	 * @mutates this.app.workspace.tree_collapsed_all - what it closed
	 */
	collapse_all(): void {
		this.app.workspace.tree_collapsed_all = {
			expanded: Array.from(this.expanded),
			collapsed_roots: Array.from(this.collapsed_roots)
		};
		this.expanded.clear();
		for (const row of this.rows) {
			if (row.kind === 'root') this.collapsed_roots.add(row.path);
		}
	}

	/**
	 * Expands what the last `collapse_all` closed: the folders, and the roots
	 * that were open. With nothing kept, or when what it kept shows no root open,
	 * it opens every root instead, and folders still in `expanded` show open under
	 * them. Expanding every folder is `expand_all_below`'s.
	 *
	 * @mutates this.app.workspace.tree_collapsed_all - cleared
	 */
	expand_all(): void {
		const { workspace } = this.app;
		const kept = workspace.tree_collapsed_all;
		workspace.tree_collapsed_all = null;
		if (!kept) {
			this.collapsed_roots.clear();
			return;
		}
		for (const folder of kept.expanded) this.expanded.add(folder);
		const collapsed = new Set(kept.collapsed_roots);
		for (const root of Array.from(this.collapsed_roots)) {
			if (!collapsed.has(root)) this.collapsed_roots.delete(root);
		}
		// what was kept shows nothing expanded — every root closed, its folders under them
		if (!this.has_expanded) this.collapsed_roots.clear();
	}

	/**
	 * How many files the index holds below the folder at `path`, at any depth
	 * (`DiskfileTreeIndex.count_files_below`).
	 */
	count_files_below(path: string): number {
		return this.app.diskfiles.index.tree_index.count_files_below(path);
	}

	/**
	 * Expands `row` and every folder below it, except the folders the rows
	 * never show (the source's `is_ignored_dir`) and unfocused repos, which
	 * it doesn't focus. The rows then list every file in them, which windowing
	 * keeps cheap to render but not to derive. It doesn't ask first: a caller
	 * does, past `EXPAND_ALL_BELOW_CONFIRM_FILE_COUNT`.
	 */
	expand_all_below(row: DiskfileTreeDirRow): void {
		this.set_expanded(row, true);
		const stack = [row.path];
		while (stack.length) {
			const dir = stack.pop()!;
			for (const child of this.get_children(dir).dirs) {
				if (this.#source.is_ignored_dir(child)) continue;
				// an unfocused repo's row has nothing to expand, and expanding one focuses it
				if (this.#source.get_repo(child)?.focused === false) continue;
				this.expanded.add(child);
				stack.push(child);
			}
		}
	}

	/**
	 * Collapses `row` and every folder below it, so expanding it again shows
	 * one level. Expansion is by path, so a nested root's own row shows the
	 * folders below it collapsed too.
	 */
	collapse_below(row: DiskfileTreeDirRow): void {
		this.set_expanded(row, false);
		const top = row.chain[0]!;
		for (const folder of Array.from(this.expanded)) {
			if (folder.startsWith(top)) this.expanded.delete(folder);
		}
	}

	/**
	 * Starts naming a new file or folder inline, inside root or folder `row`
	 * (a compact row's innermost folder): expands it and shows the input as its
	 * first child, made active so the tree scrolls to it. Replaces any create
	 * or rename in progress.
	 */
	start_create(row: DiskfileTreeDirRow, kind: DiskfileCreateKind): void {
		this.notice = null;
		this.set_expanded(row, true);
		this.naming = new DiskfileTreeCreate(row.root, row.path, kind);
		this.active_key = to_diskfile_tree_create_key(row.root, row.path);
		this.scroll_request++;
	}

	/**
	 * Starts renaming the file `row` shows inline: the input replaces its row,
	 * made active so the tree scrolls to it, its current name filled in.
	 * Replaces any create or rename in progress.
	 *
	 * @returns whether it started — `false`, changing nothing, when the file isn't
	 *   on disk to rename (`Diskfiles.can_rename`)
	 */
	start_rename(row: DiskfileTreeFileRow): boolean {
		const path = row.path as DiskfilePath;
		if (!untrack(() => this.app.diskfiles.can_rename(path))) return false;
		this.notice = null;
		this.naming = new DiskfileTreeRename(row.root, path);
		this.active_key = row.key;
		this.scroll_request++;
		return true;
	}

	/** F2: starts renaming the active row's file inline — see `start_rename`. */
	rename_active(): boolean {
		const row = this.#take_active_row();
		return row?.kind === 'file' ? this.start_rename(row) : false;
	}

	/**
	 * Ends the create or rename in progress. One already in flight isn't
	 * stopped: it can still land, and be revealed. A create's active row goes
	 * back to its folder; a rename's is its file's row already.
	 */
	cancel_naming(): void {
		const { naming } = this;
		if (!naming) return;
		this.naming = null;
		if (
			naming.kind === 'create' &&
			this.active_key === to_diskfile_tree_create_key(naming.root, naming.dir)
		) {
			this.active_key = to_diskfile_tree_row_key(naming.root, naming.dir);
		}
	}

	/**
	 * Commits what `naming` names, then ends it. An empty name ends it doing
	 * nothing, as does a rename to the file's own name, untouched or the same
	 * once trimmed. Does nothing while the commit is already in flight.
	 *
	 * A refused name, or a failed create or rename, doesn't end it, and sets
	 * `error`. A failure whose input isn't there to show it (gone meanwhile,
	 * scrolled out, or left for another row) says why in `notice` too.
	 *
	 * When this one succeeds while another create or rename is open, it leaves
	 * no note, and only a new file may be revealed (`reveal_created`).
	 *
	 * A create's name is parsed by `parse_new_diskfile_name`, so `a/b.ts`
	 * creates the folders on the way. A new file is selected in a permanent
	 * tab and revealed (`Diskfiles.create_file_at`); a new folder joins
	 * `created_dirs` — it's empty, so the index won't list it — and is
	 * revealed and expanded. What the file index skips can't show, so
	 * `notice` says why.
	 *
	 * A rename's name is parsed by `parse_diskfile_rename_name` and sent
	 * through the `file_rename` intent, which moves everything that follows
	 * the file, the tree's active row included. The file is revealed at its
	 * new name, or `notice` says why when the file index skips that name.
	 *
	 * @returns whether something was created or renamed
	 */
	async commit_naming(): Promise<boolean> {
		const { naming } = this;
		if (!naming || naming.pending) return false;
		// an untouched name, though it holds whitespace the parse would trim, renames nothing
		if (!naming.name || (naming.kind === 'rename' && naming.name === naming.current)) {
			this.cancel_naming();
			return false;
		}
		const parsed = naming.parse();
		if (!parsed.ok) {
			naming.error = parsed.message;
			return false;
		}
		if (naming.kind === 'rename' && parsed.value === naming.current) {
			this.cancel_naming();
			return false;
		}
		naming.error = null;
		naming.pending = true;
		let path: DiskfilePath;
		try {
			if (naming.kind === 'rename') {
				const result = await this.app.intents.file_rename({
					path: naming.path,
					name: parsed.value
				});
				if (!result.ok) {
					this.#fail(naming, result.error.message);
					return false;
				}
				path = result.value.path;
			} else {
				// `dir` has a trailing slash, and the parsed name has no leading one
				path = parse_or_throw(DiskfilePath, naming.dir + parsed.value);
				if (naming.create_kind === 'file') {
					await this.app.diskfiles.create_file_at(path);
				} else {
					await this.app.diskfiles.create_directory_at(path);
				}
			}
		} catch (error) {
			this.#fail(naming, to_error_message(error));
			return false;
		} finally {
			naming.pending = false;
		}
		// another create or rename, open by now, keeps the tree at its input
		const replaced = this.naming !== null && this.naming !== naming;
		if (this.naming === naming) this.cancel_naming();
		if (naming.kind === 'rename') {
			if (!replaced && !this.reveal(path)) this.#note_unshown(path, 'renamed');
			return true;
		}
		const created = normalize_path(path);
		const shown = naming.create_kind === 'folder' ? created + '/' : created;
		if (naming.create_kind === 'folder') {
			this.created_dirs.add(shown);
			if (!replaced && this.reveal(shown)) {
				const row = this.active_row;
				if (row?.kind === 'dir' && row.path === shown) this.set_expanded(row, true);
			}
		}
		if (!replaced) this.#note_unshown(shown, 'created');
		return true;
	}

	/**
	 * Records why `naming`'s commit failed: on it, for its input to show,
	 * scrolled into view (a mounted input may sit just off screen, among the
	 * rows the tree renders past its edges) — and, when no input shows it
	 * (its row stopped showing, the tree went, another create or rename
	 * started, its row is scrolled out and may never come back, or the user
	 * moved on to another row), in `notice`, so the failure isn't silent. A
	 * create's note names its path in the root; a rename's, the file's name.
	 */
	#fail(naming: DiskfileTreeCreate | DiskfileTreeRename, message: string): void {
		naming.error = message;
		if (this.naming === naming && naming.mounted && this.active_index === this.naming_index) {
			this.scroll_request++;
			return;
		}
		this.notice =
			naming.kind === 'rename'
				? `couldn’t rename ${naming.current}: ${message}`
				: `couldn’t create ${to_relative_path(naming.dir + naming.name.trim(), naming.root)}: ${message}`;
	}

	/**
	 * Says in `notice` why the file or folder at `path`, just created or
	 * renamed, won't show, when the file index skips it.
	 *
	 * @param path - a file's path, or a folder's with a trailing `/`
	 */
	#note_unshown(path: string, done: 'created' | 'renamed'): void {
		const { diskfiles } = this.app;
		const unslashed = path.endsWith('/') ? path.slice(0, -1) : path;
		const root = to_innermost_root(unslashed, diskfiles.indexed_roots);
		const skipped = root && diskfiles.to_unindexed(path);
		if (!skipped) return;
		const what =
			done === 'renamed'
				? `renamed to ${unslashed.slice(unslashed.lastIndexOf('/') + 1)}`
				: `created ${to_relative_path(unslashed, root)}`;
		this.notice = `${what}, which the tree doesn’t show: ${to_unindexed_reason(skipped, root)}`;
	}

	/**
	 * Makes row `index` (clamped to the rows) active and asks for it to scroll
	 * into view. The keyboard passes over `naming`'s input row, which it
	 * can't act on — to the next row in `direction`, else the one before — so
	 * focus never moves into the input without the user choosing it.
	 */
	move_to(index: number, direction: 1 | -1 = 1): void {
		const { rows } = this;
		if (!rows.length) return;
		let i = clamp(index, 0, rows.length - 1);
		if (is_diskfile_tree_naming_row(rows[i])) {
			const past = i + direction;
			i = past >= 0 && past < rows.length ? past : i - direction;
		}
		const row = rows[i];
		if (!row || is_diskfile_tree_naming_row(row)) return;
		this.active_key = row.key;
		this.scroll_request++;
	}

	/** Moves the active row by `delta` rows, or to the first row when none is active. */
	move(delta: number): void {
		const index = this.active_index;
		this.move_to(index === -1 ? 0 : index + delta, delta < 0 ? -1 : 1);
	}

	/**
	 * The active row, made `active_key` — so acting on the row a hidden one
	 * fell back to (see `active_index`) continues from it, not from the stale
	 * row below it once that shows again.
	 */
	#take_active_row(): DiskfileTreeRow | undefined {
		const row = this.active_row;
		if (row && row.key !== this.active_key) this.active_key = row.key;
		return row;
	}

	/**
	 * ArrowRight: expands a collapsed folder, or moves into an expanded one's
	 * first child; focuses an unfocused repo (`focus_repo`). With no active row,
	 * moves to the first.
	 */
	expand_active(): void {
		const row = this.#take_active_row();
		if (!row) {
			this.move_to(0);
			return;
		}
		if (row.kind === 'unfocused') {
			void this.focus_repo(row);
			return;
		}
		if (row.kind === 'file' || is_diskfile_tree_naming_row(row)) return;
		if (!row.expanded) {
			this.set_expanded(row, true);
			return;
		}
		// into its first child past the inline input's row — none, when the input is all it holds
		let next = this.active_index + 1;
		if (is_diskfile_tree_naming_row(this.rows[next])) next++;
		if (this.rows[next]?.parent_key === row.key) this.move_to(next);
	}

	/**
	 * ArrowLeft: collapses an expanded folder, or moves to the parent row. With no
	 * active row, moves to the first.
	 */
	collapse_active(): void {
		const row = this.#take_active_row();
		if (!row) {
			this.move_to(0);
			return;
		}
		if ((row.kind === 'root' || row.kind === 'dir') && row.expanded) {
			this.set_expanded(row, false);
			return;
		}
		if (row.parent_key !== null) {
			this.active_key = row.parent_key;
			this.scroll_request++;
		}
	}

	/**
	 * Enter and Space: opens the active file — in a permanent tab if
	 * `open_not_preview`, else a preview, through the `tab_open` intent — toggles
	 * the active folder, or focuses the active unfocused repo. Does nothing with
	 * no active row, or on `naming`'s input row.
	 */
	open_active(open_not_preview: boolean): void {
		const row = this.#take_active_row();
		if (!row || is_diskfile_tree_naming_row(row)) return;
		if (row.kind === 'unfocused') {
			void this.focus_repo(row);
		} else if (row.kind === 'file') {
			const path = row.path as DiskfilePath;
			// a file row is a file on disk, or one kept for a draft or a tab
			if (untrack(() => this.app.diskfiles.has_path(path))) {
				this.app.intents.tab_open({ tab: to_file_tab_address(path), permanent: open_not_preview });
			}
		} else {
			this.toggle(row);
		}
	}

	/**
	 * Focuses the unfocused repo `row` shows (`Projects.focus_repo`), so its
	 * files are indexed, and shows them: the row turns into its folder's row,
	 * expanded, and scrolls into view if it's the active one. A failure says why
	 * in `notice`.
	 *
	 * @returns whether the backend focused it — `false`, with no notice, when a
	 *   focus or unfocus of the repo is already in flight
	 */
	async focus_repo(row: DiskfileTreeUnfocusedRow): Promise<boolean> {
		const { projects } = this.app;
		const dir = row.path as DiskfileDirectoryPath;
		if (projects.pending_repos.has(dir)) return false;
		this.notice = null;
		// expanded before it's a folder row, so it shows open as soon as it is
		this.expanded.add(dir);
		const result = await projects.focus_repo(row.project_root as DiskfileDirectoryPath, dir);
		if (!result.ok) {
			this.expanded.delete(dir);
			this.notice = `couldn’t focus ${row.label}: ${result.error.message}`;
			return false;
		}
		if (this.active_key === row.key) this.scroll_request++;
		return true;
	}

	/**
	 * Unfocuses the focused repo `row` shows (`Projects.unfocus_repo`): its
	 * files leave the tree, and the row turns into a lazy one. A failure says
	 * why in `notice`.
	 *
	 * @returns whether the backend unfocused it — `false`, with no notice, when a
	 *   focus or unfocus of the repo is already in flight, or `row` isn't an open
	 *   registry's repo
	 */
	async unfocus_repo(row: DiskfileTreeDirRow): Promise<boolean> {
		const { projects } = this.app;
		const dir = row.path as DiskfileDirectoryPath;
		const project = projects.repos.get(dir);
		if (!project || projects.pending_repos.has(dir)) return false;
		this.notice = null;
		const result = await projects.unfocus_repo(project.root, dir);
		if (!result.ok) {
			this.notice = `couldn’t unfocus ${row.label}: ${result.error.message}`;
			return false;
		}
		return true;
	}

	/**
	 * Reveals a file this client just created (`Diskfiles.create_file_at`) —
	 * unless an inline create or rename other than one in flight is open,
	 * which keeps the tree at its input.
	 *
	 * @returns whether it was revealed
	 */
	reveal_created(path: string): boolean {
		const { naming } = this;
		if (naming && !naming.pending) return false;
		return this.reveal(path);
	}

	/**
	 * Shows the file or folder at `path`: expands its ancestors, makes its row
	 * active, and asks for it to scroll into view. A folder inside a compact
	 * row reveals that row, as it was — its own chain isn't expanded. It's
	 * shown under the innermost root holding it. A root's path reveals its
	 * row.
	 *
	 * @param path - a file's path, or a folder's with a trailing `/`
	 * @returns whether it's shown — `false`, changing nothing, when the path isn't
	 *   in the tree, or is under an ignored folder or an unfocused repo
	 */
	reveal(path: string): boolean {
		const root_row = this.rows.find((row) => row.kind === 'root' && row.path === path);
		if (root_row) {
			this.active_key = root_row.key;
			this.scroll_request++;
			return true;
		}
		const root = to_innermost_root(path, this.app.diskfiles.explorer_roots);
		if (!root) return false;
		const dirs = to_file_directories(path.endsWith('/') ? path.slice(0, -1) : path, root);
		const parent = dirs[0];
		if (!parent) return false;
		// a folder the root's walk never enters hides everything below it, so check
		// each folder from `path` (if a folder) up to the root's child before changing anything
		const folders = path.endsWith('/') ? [path, ...dirs] : dirs;
		for (let i = 0; i + 1 < folders.length; i++) {
			if (this.#source.is_ignored_dir(folders[i]!)) return false;
		}
		// nor does an unfocused repo's row show what's below it, such as a file kept for its tab
		if (dirs.some((dir) => dir !== root && this.#source.get_repo(dir)?.focused === false)) {
			return false;
		}
		const siblings = this.get_children(parent);
		if (!(path.endsWith('/') ? siblings.dirs : siblings.files).includes(path)) return false;
		// a folder's own compact row: the ancestors that hold only the next one down to it
		let own_row = 0;
		if (path.endsWith('/')) {
			let below = path;
			while (
				own_row < dirs.length &&
				dirs[own_row] !== root &&
				// a repo's folder is never part of a compact row, from either side
				!this.#source.get_repo(below) &&
				!this.#source.get_repo(dirs[own_row]!) &&
				this.#source.get_only_child_dir(dirs[own_row]!) === below
			) {
				below = dirs[own_row++]!;
			}
		}
		this.collapsed_roots.delete(root);
		for (let i = own_row; i < dirs.length; i++) {
			if (dirs[i] !== root) this.expanded.add(dirs[i]!);
		}
		// the row showing `path`: its own, or the compact row a folder is part of —
		// the shortest folder row under the root whose path starts with it
		let found: DiskfileTreeRow | undefined;
		for (const row of this.rows) {
			if (row.kind === 'create' || row.root !== root || !row.path.startsWith(path)) continue;
			if (row.path === path) {
				found = row;
				break;
			}
			if (row.kind === 'dir' && (!found || row.path.length < found.path.length)) found = row;
		}
		if (!found) return false;
		this.active_key = found.key;
		this.scroll_request++;
		return true;
	}
}
