import { meta } from '@fuzdev/fuz_schema/meta.ts';
import {
	array,
	boolean,
	check,
	integer,
	literal,
	loose_object,
	max_length,
	max_value,
	message,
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
	unknown,
	tagged_union,
	void as fuz_void,
	with_default,
	with_default_fn,
	type Infer
} from '@fuzdev/fuz_schema/schema.ts';
import { Blake3Hash, Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import type {} from '@fuzdev/fuz_app/id_access.ts';
import { JsonrpcRequestId } from '@fuzdev/fuz_app/http/jsonrpc.ts';
import type {
	RemoteNotificationActionSpec,
	RequestResponseActionSpec,
	ActionSpecUnion
} from '@fuzdev/fuz_app/actions/action_spec.ts';
import { heartbeat_action_spec } from '@fuzdev/fuz_app/actions/heartbeat.ts';
import { cancel_action_spec } from '@fuzdev/fuz_app/actions/cancel.ts';
import { peer_ping_action_spec } from '@fuzdev/fuz_app/actions/peer_ping.ts';
import { protocol_action_specs } from '@fuzdev/fuz_app/actions/protocol.ts';

// Re-export so codegen (which builds `import * as specs from './action_specs'`)
// resolves `specs.heartbeat_action_spec` / `specs.cancel_action_spec` /
// `specs.peer_ping_action_spec` via the namespace lookup (the `peer/ping`
// method's spec identifier sanitizes to `peer_ping_action_spec`). The runtime
// array `all_action_specs` references each spec once via `protocol_action_specs`;
// the re-exports are name aliases only — nothing is duplicated at runtime. A
// `create_protocol_aware_qualifier`-style helper in fuz_app could eliminate this
// enumeration; tracked as a follow-up.
export { heartbeat_action_spec, cancel_action_spec, peer_ping_action_spec };

import {
	DiskfileChange,
	DiskfileDirectoryPath,
	DiskfileExplorerMode,
	DiskfilePath,
	DiskfileUnloadedReason,
	SerializableDisknode,
	SnapshotFiles,
	WireTime
} from './diskfile_types.ts';
import { ERROR_INVALID_PATH, is_path_absolute } from './diskfile_helpers.ts';
import { MarkdownViewMode } from './markdown_view_mode.ts';
import { DiskfileCompareBase } from './diskfile_compare.ts';
import { ERROR_TERMINAL_COMMAND_NOT_FOUND } from './terminal_helpers.ts';
import { ProviderStatus, ProviderName } from './provider_types.ts';
import { JobSnapshot } from './job_types.ts';
import { TranscriptSegment } from './transcript_types.ts';
import { CompletionMessage, CompletionRequest, CompletionResponse } from './completion_types.ts';
import { ProjectInfoJson, ProjectRev, ProjectWatchStatus } from './project_types.ts';
import type { IntentActionSpec } from './intent_spec.ts';

// -- Shared sub-schemas -----------------------------------------------------

/**
 * Progress-token envelope shared by streaming actions. Carries the caller's
 * `progressToken` so streamed `*_progress` notifications can be correlated
 * with the originating request. `loose_object` lets transports tack on
 * additional MCP-style metadata without a schema bump.
 */
export const ProgressMeta = loose_object({ progressToken: optional(Uuid) });
export type ProgressMeta = Infer<typeof ProgressMeta>;

// -- Input/output schemas ---------------------------------------------------

/**
 * Output for `ping`. Echoes the JSON-RPC request id back as `ping_id`.
 * A fuz_schema `object` (refuses unknown keys), since it embeds fuz_app's
 * fuz_schema `JsonrpcRequestId`.
 */
export const PingOutput = object({
	ping_id: JsonrpcRequestId
});
export type PingOutput = Infer<typeof PingOutput>;

/** The most UTF-16 code units in a `TerminalDisplay`'s `name`. */
export const TERMINAL_DISPLAY_NAME_MAX_LENGTH = 256;

/** The most UTF-16 code units in a `TerminalDisplay`'s `command` and in each of its `args`. */
export const TERMINAL_DISPLAY_TEXT_MAX_LENGTH = 4096;

/** The most `args` in a `TerminalDisplay`. */
export const TERMINAL_DISPLAY_ARGS_MAX_LENGTH = 64;

/**
 * What the client calls a terminal: its name, the command line it types into
 * the shell (which `terminal_create`'s own `command` and `args` don't say —
 * that's the shell), and its preset. The daemon keeps it for as long as the
 * terminal runs and lists it in `session_load`, so a reloaded client can show
 * the terminals it picks back up; it never reads it. Bounded, since it's
 * held. Twin of `TerminalDisplay` in `crates/zzz_server`.
 */
export const TerminalDisplay = object({
	name: pipe(string, max_length(TERMINAL_DISPLAY_NAME_MAX_LENGTH)),
	command: pipe(string, max_length(TERMINAL_DISPLAY_TEXT_MAX_LENGTH)),
	args: pipe(
		array(pipe(string, max_length(TERMINAL_DISPLAY_TEXT_MAX_LENGTH))),
		max_length(TERMINAL_DISPLAY_ARGS_MAX_LENGTH)
	),
	preset_id: optional(Uuid)
});
export type TerminalDisplay = Infer<typeof TerminalDisplay>;

/** One of the caller's terminals as `session_load` lists it. Twin of `TerminalInfo` in `crates/zzz_server`. */
export const TerminalInfo = object({
	terminal_id: Uuid,
	/** The directory it started in, when its creator named one. */
	cwd: optional(string),
	/** What its creator called it (`terminal_create`'s `display`). */
	display: optional(TerminalDisplay)
});
export type TerminalInfo = Infer<typeof TerminalInfo>;

/**
 * Inner payload of `session_load`. The fields here are the actual session
 * snapshot — files and the roots they cover, scoped dirs, provider status,
 * projects, the caller's terminals, and the server instance. The frontend
 * loads it at boot and again after every reconnect, reconciling its state to
 * it (see `Frontend.load_session`).
 *
 * TODO extract to `diskfile_types.ts` (or a session-specific module) once
 * the Rust backend grows its own typed session response and we can move
 * this schema to the shared boundary.
 */
export const SessionLoadData = object({
	zzz_dir: DiskfileDirectoryPath,
	scoped_dirs: array(DiskfileDirectoryPath),
	/**
	 * The daemon's home directory, canonical, which a `~` in a path the
	 * client is given (`?open=~/…`) expands to; null when it has none.
	 */
	home_dir: nullable(DiskfileDirectoryPath),
	/** Every indexed file's metadata, grouped by filer dir (`decode_snapshot_files`). */
	files: SnapshotFiles,
	/**
	 * The roots of the backend's permanent filers and the ones the open
	 * projects keep, each covered by `files` as deep as its filer indexes — a
	 * whole tree, or a registry root's top level alone. A known file under one
	 * of them that `files` lacks is no longer indexed: gone from disk, or in a
	 * repo under a registry root that isn't focused.
	 */
	file_roots: array(DiskfileDirectoryPath),
	provider_status: array(ProviderStatus),
	projects: array(ProjectInfoJson),
	/**
	 * The daemon's project rev when `projects` was read: every project change
	 * up to it is in them, and none after. A held project the snapshot
	 * doesn't list is closed only when the rev held of it is no newer.
	 * `files` are read after it, outside the lock: a change committed between
	 * can show in them, and on a socket its `project_changed` arrives before
	 * this reply.
	 */
	projects_rev: ProjectRev,
	/** The caller's live terminals, in the order they were created. */
	terminals: array(TerminalInfo),
	/** The caller's jobs, oldest first — running, queued, and recent finished ones. */
	jobs: array(JobSnapshot),
	/**
	 * Minted each time the backend starts — a different id than the last
	 * snapshot's means it restarted, losing its terminals and open projects.
	 */
	server_instance_id: Uuid
});
export type SessionLoadData = Infer<typeof SessionLoadData>;

/**
 * Output for `session_load`. The `data` wrapper is historical; the Rust
 * backend serializes this exact shape (`SessionLoadResult` in
 * `crates/zzz_server`), so flattening it is a coordinated wire change on
 * both sides.
 */
export const SessionLoadOutput = object({
	data: SessionLoadData
});
export type SessionLoadOutput = Infer<typeof SessionLoadOutput>;

/**
 * Input for `filer_change`: the change, and the file's disknode — its
 * metadata, without its contents.
 */
export const FilerChangeInput = object({
	change: DiskfileChange,
	disknode: SerializableDisknode
});
export type FilerChangeInput = Infer<typeof FilerChangeInput>;

/** Input for `diskfile_read`. */
export const DiskfileReadInput = object({
	path: DiskfilePath
});
export type DiskfileReadInput = Infer<typeof DiskfileReadInput>;

/**
 * Output for `diskfile_read`. `contents` is `null` exactly when
 * `unloaded_reason` says why, and `hash` is `null` with it: otherwise it's
 * the BLAKE3 of the bytes read (bare lowercase hex) — what a save based on
 * these contents sends back as `diskfile_update`'s `expected_hash`. `size`
 * is in bytes: the contents' length when
 * they're loaded, the bytes read when they aren't UTF-8, and for a file too
 * large, its size when opened — or the limit plus one byte, a lower bound,
 * for one that grew past the limit during the read. `ctime` /
 * `mtime` are a disknode's (whole milliseconds since the epoch, `null` when the
 * backend couldn't say), taken before the read, so a write racing it leaves
 * them older than the contents, never newer.
 */
export const DiskfileReadOutput = object({
	contents: nullable(string),
	unloaded_reason: nullable(DiskfileUnloadedReason),
	hash: nullable(Blake3Hash),
	size: number,
	ctime: WireTime,
	mtime: WireTime
});
export type DiskfileReadOutput = Infer<typeof DiskfileReadOutput>;

/**
 * Input for `diskfile_update`. `expected_hash` makes the save a
 * compare-and-swap: the `hash` of the `diskfile_read` the edit is based on,
 * and the file is written only if it still holds those bytes — else
 * `conflict` / `disk_changed`, nothing written. Omitted, the save writes
 * whatever is on disk: forcing a write the client can't base on a read.
 * Recreating a deleted file is `diskfile_create`, exclusive, not this.
 */
export const DiskfileUpdateInput = object({
	path: DiskfilePath,
	content: string,
	expected_hash: optional(Blake3Hash)
});
export type DiskfileUpdateInput = Infer<typeof DiskfileUpdateInput>;

/**
 * Output for `diskfile_update`: the BLAKE3 of the bytes written, in
 * `diskfile_read`'s `hash` form — the base of the next save, with no read
 * in between.
 */
export const DiskfileUpdateOutput = object({
	hash: Blake3Hash
});
export type DiskfileUpdateOutput = Infer<typeof DiskfileUpdateOutput>;

/** Input for `diskfile_create`. */
export const DiskfileCreateInput = object({
	path: DiskfilePath,
	content: string
});
export type DiskfileCreateInput = Infer<typeof DiskfileCreateInput>;

/** Input for `media_finalize`. */
export const MediaFinalizeInput = object({
	path: DiskfilePath
});
export type MediaFinalizeInput = Infer<typeof MediaFinalizeInput>;

/** Output for `media_finalize`: the rewritten file's size in bytes. */
export const MediaFinalizeOutput = object({
	size: number
});
export type MediaFinalizeOutput = Infer<typeof MediaFinalizeOutput>;

/** Input for `transcription_create`. */
export const TranscriptionCreateInput = object({
	path: DiskfilePath,
	/** A language code like `en`, or `auto` (the default) to detect it. */
	language: optional(string)
});
export type TranscriptionCreateInput = Infer<typeof TranscriptionCreateInput>;

/** Output for `transcription_create`: the job that will do it. */
export const TranscriptionCreateOutput = object({
	job_id: Uuid
});
export type TranscriptionCreateOutput = Infer<typeof TranscriptionCreateOutput>;

/** Input for the `transcription_progress` notification. */
export const TranscriptionProgressInput = object({
	job_id: Uuid,
	/** The segments decoded since the last notification. */
	segments: array(TranscriptSegment)
});
export type TranscriptionProgressInput = Infer<typeof TranscriptionProgressInput>;

/** Input for `job_cancel`. */
export const JobCancelInput = object({
	job_id: meta(Uuid, { id_access: { kind: 'own', grain: 'account' } })
});
export type JobCancelInput = Infer<typeof JobCancelInput>;

/**
 * A saved workspace's root: the project's root directory, `null` for the
 * window with no project open.
 */
export const WorkspaceRoot = nullable(DiskfileDirectoryPath);
export type WorkspaceRoot = Infer<typeof WorkspaceRoot>;

/**
 * A saved workspace's snapshot version, positive and within an `i32` (the
 * row's `version` column).
 */
export const WorkspaceVersion = pipe(number, integer, min_value(1), max_value(2_147_483_647));
export type WorkspaceVersion = Infer<typeof WorkspaceVersion>;

/**
 * A saved workspace's snapshot: a JSON object, opaque to the daemon — the
 * frontend's `Workspace` JSON at `version`, which it reads only at its own.
 * Key order isn't kept (the daemon and `jsonb` reorder keys): any order the
 * frontend needs lives in arrays. A NUL anywhere in it (`\u0000`, which
 * `jsonb` can't store) is refused before any handler, as in every action's
 * params (fuz_app's `ERROR_PARAMS_NUL`).
 */
export const WorkspaceData = record(unknown);
export type WorkspaceData = Infer<typeof WorkspaceData>;

/**
 * The largest snapshot `workspace_save` stores, in bytes of compact JSON
 * (UTF-8) — twin of the daemon's `WORKSPACE_DATA_MAX_BYTES`.
 */
export const WORKSPACE_DATA_MAX_BYTES = 1024 * 1024;

/** `workspace_save`'s refusal of a snapshot over `WORKSPACE_DATA_MAX_BYTES` (`invalid_params`). */
export const ERROR_WORKSPACE_TOO_LARGE = 'workspace_too_large';

/** Input for `workspace_load`. */
export const WorkspaceLoadInput = object({ root: WorkspaceRoot });
export type WorkspaceLoadInput = Infer<typeof WorkspaceLoadInput>;

/** A workspace as saved: its snapshot and the version it was written at. */
export const SavedWorkspace = object({ version: WorkspaceVersion, data: WorkspaceData });
export type SavedWorkspace = Infer<typeof SavedWorkspace>;

/** Output for `workspace_load`: the saved workspace, `null` when none is saved at the root. */
export const WorkspaceLoadOutput = object({ workspace: nullable(SavedWorkspace) });
export type WorkspaceLoadOutput = Infer<typeof WorkspaceLoadOutput>;

/**
 * Input for `workspace_save`. The daemon refuses a `data` over
 * `WORKSPACE_DATA_MAX_BYTES` of compact JSON (`workspace_too_large`).
 */
export const WorkspaceSaveInput = object({
	root: WorkspaceRoot,
	version: WorkspaceVersion,
	data: WorkspaceData
});
export type WorkspaceSaveInput = Infer<typeof WorkspaceSaveInput>;

/** Input for the `job_changed` notification. */
export const JobChangedInput = object({
	job: JobSnapshot
});
export type JobChangedInput = Infer<typeof JobChangedInput>;

/** Input for `diskfile_delete`. */
export const DiskfileDeleteInput = object({
	path: DiskfilePath
});
export type DiskfileDeleteInput = Infer<typeof DiskfileDeleteInput>;

/** Input for `diskfile_rename`: the file, and its new name in its own directory. */
export const DiskfileRenameInput = object({
	path: DiskfilePath,
	/** One plain path component — the daemon refuses anything else, and the file's own name. */
	name: string
});
export type DiskfileRenameInput = Infer<typeof DiskfileRenameInput>;

/** A file `diskfile_rename` moved: its path before and after. */
export const DiskfileRenamed = object({
	path: DiskfilePath,
	new_path: DiskfilePath
});
export type DiskfileRenamed = Infer<typeof DiskfileRenamed>;

/** Output of `diskfile_rename`: the file first, then each companion moved with it. */
export const DiskfileRenameOutput = object({
	renamed: array(DiskfileRenamed)
});
export type DiskfileRenameOutput = Infer<typeof DiskfileRenameOutput>;

/** Input for `directory_create`. */
export const DirectoryCreateInput = object({
	path: DiskfilePath
});
export type DirectoryCreateInput = Infer<typeof DirectoryCreateInput>;

/** Input for `completion_create`. */
export const CompletionCreateInput = object({
	completion_request: CompletionRequest,
	_meta: optional(ProgressMeta)
});
export type CompletionCreateInput = Infer<typeof CompletionCreateInput>;

/** Output for `completion_create`. */
export const CompletionCreateOutput = object({
	completion_response: CompletionResponse,
	_meta: optional(ProgressMeta)
});
export type CompletionCreateOutput = Infer<typeof CompletionCreateOutput>;

/**
 * Input for `completion_progress`.
 *
 * TODO improve `chunk` schema. Today it carries a loose provider-shaped
 * payload (`model`, `created_at`, `done`, `message`); add `done_reason`,
 * timing fields (`total_duration`, `load_duration`, `prompt_eval_*`,
 * `eval_*`), `thinking`, `images`, `tool_calls` as more provider streams land.
 */
export const CompletionProgressInput = object({
	chunk: optional(
		loose_object({
			model: optional(string),
			created_at: optional(string),
			done: optional(boolean),
			message: optional(CompletionMessage)
		})
	),
	_meta: optional(ProgressMeta)
});
export type CompletionProgressInput = Infer<typeof CompletionProgressInput>;

/**
 * Input for the show / hide intents (`palette_toggle`, `nav_toggle`,
 * `auxbar_toggle`, `panel_toggle`, `terminal_toggle`,
 * `diskfile_details_toggle`). Optional — omit it to toggle, pass `{show}` to
 * set.
 */
export const UiToggleInput = optional(object({ show: optional(boolean) }));
export type UiToggleInput = Infer<typeof UiToggleInput>;

/** Output for the show / hide intents: whether it shows now. */
export const UiToggleOutput = object({ show: boolean });
export type UiToggleOutput = Infer<typeof UiToggleOutput>;

/** Input for `explorer_mode_set`: show the file explorer as a list or a tree. */
export const ExplorerModeSetInput = object({ mode: DiskfileExplorerMode });
export type ExplorerModeSetInput = Infer<typeof ExplorerModeSetInput>;

/** Input for `file_reveal`: a file's path, or a folder's with a trailing `/`. */
export const FileRevealInput = object({ path: DiskfilePath });
export type FileRevealInput = Infer<typeof FileRevealInput>;

/** Output for `file_reveal`: whether the path is in the tree, so its row was revealed. */
export const FileRevealOutput = object({ revealed: boolean });
export type FileRevealOutput = Infer<typeof FileRevealOutput>;

/** Input for `path_open`: the path to open, a file or a directory. */
export const PathOpenInput = object({ path: DiskfilePath });
export type PathOpenInput = Infer<typeof PathOpenInput>;

/**
 * Output for `path_open`: the root of the project the open landed in —
 * `null` when it was closed here meanwhile — and whether a file opened in a
 * tab.
 */
export const PathOpenOutput = object({ root: nullable(DiskfileDirectoryPath), file: boolean });
export type PathOpenOutput = Infer<typeof PathOpenOutput>;

/** Input for `file_rename`: the file, and its new name in its own directory. */
export const FileRenameInput = object({ path: DiskfilePath, name: string });
export type FileRenameInput = Infer<typeof FileRenameInput>;

/** Output for `file_rename`: the file's new path. */
export const FileRenameOutput = object({ path: DiskfilePath });
export type FileRenameOutput = Infer<typeof FileRenameOutput>;

/** Input for `project_activate`: the open project's root. */
export const ProjectActivateInput = object({ root: DiskfileDirectoryPath });
export type ProjectActivateInput = Infer<typeof ProjectActivateInput>;

/** Output for `project_activate`: whether a project with that root is open here. */
export const ProjectActivateOutput = object({ found: boolean });
export type ProjectActivateOutput = Infer<typeof ProjectActivateOutput>;

/**
 * The app's views, each with its route — `home` is `/`. `view_show` shows
 * all but the sidebar's (`ViewShowName`), which `sidebar_toggle` shows.
 */
export const ViewName = literals([
	'home',
	'about',
	'actions',
	'capabilities',
	'chats',
	'files',
	'jobs',
	'models',
	'projects',
	'prompts',
	'providers',
	'recordings',
	'settings',
	'tabs'
]);
export type ViewName = Infer<typeof ViewName>;

/** The views the sidebar shows, one at a time — the rail's. */
export const SidebarViewName = literals(['files', 'chats', 'projects'] satisfies Array<ViewName>);
export type SidebarViewName = Infer<typeof SidebarViewName>;

/**
 * Input for `sidebar_toggle`. Optional — omit it to toggle the sidebar;
 * `view` shows that view, or hides the sidebar when it shows it already
 * (VS Code's activity bar), unless `show` sets it.
 */
export const SidebarToggleInput = optional(
	object({ show: optional(boolean), view: optional(SidebarViewName) })
);
export type SidebarToggleInput = Infer<typeof SidebarToggleInput>;

/** Output for `sidebar_toggle`: whether the sidebar shows now, and its view. */
export const SidebarToggleOutput = object({ show: boolean, view: SidebarViewName });
export type SidebarToggleOutput = Infer<typeof SidebarToggleOutput>;

/**
 * The views `view_show` shows: the editor area's, as tabs, and the pages
 * outside the workbench (about, tabs) — not the sidebar's, which
 * `sidebar_toggle` shows, a chat's tab being `tab_open`'s.
 */
export const ViewShowName = literals([
	'home',
	'about',
	'actions',
	'capabilities',
	'jobs',
	'models',
	'prompts',
	'providers',
	'recordings',
	'settings',
	'tabs'
] satisfies Array<ViewName>);
export type ViewShowName = Infer<typeof ViewShowName>;

/** Input for `view_show`: the view, and for `prompts` the one to show (else ignored). */
export const ViewShowInput = object({ view: ViewShowName, id: optional(Uuid) });
export type ViewShowInput = Infer<typeof ViewShowInput>;

/** A file's tab: the file at `path`. */
export const FileTabAddress = object({ kind: literal('file'), path: DiskfilePath });
export type FileTabAddress = Infer<typeof FileTabAddress>;

/** A chat's tab, by the chat's id. */
export const ChatTabAddress = object({ kind: literal('chat'), id: Uuid });
export type ChatTabAddress = Infer<typeof ChatTabAddress>;

/**
 * A terminal's tab, by its cell's id — its one view in the editor, the panel
 * no longer listing it. An id naming no terminal here reads as ended: a
 * removed terminal's cell id (a parked tab), or a daemon `terminal_id` a
 * URL or a resumed snapshot named that no running terminal has.
 */
export const TerminalTabAddress = object({ kind: literal('terminal'), id: Uuid });
export type TerminalTabAddress = Infer<typeof TerminalTabAddress>;

/**
 * The views that open as editor tabs — every view but the sidebar's (files,
 * chats, projects — a file and a chat have tab kinds of their own) and the
 * pages outside the workbench (about, tabs).
 */
export const EditorViewName = literals([
	'home',
	'actions',
	'capabilities',
	'jobs',
	'models',
	'prompts',
	'providers',
	'recordings',
	'settings'
] satisfies Array<ViewName>);
export type EditorViewName = Infer<typeof EditorViewName>;

/**
 * A view's tab — a page of the app, and for a view that shows one thing, its
 * `id`: a prompt's Uuid, a model's or provider's name (which views take
 * which is `VIEWS`' `id`, checked when a tab opens).
 */
export const ViewTabAddress = object({
	kind: literal('view'),
	view: EditorViewName,
	id: optional(string)
});
export type ViewTabAddress = Infer<typeof ViewTabAddress>;

/**
 * What an editor tab shows, tagged by `kind`. A group has one tab per
 * address; a terminal's tab is its only view, so a terminal has a tab in at
 * most one group (`TerminalTabAddress`).
 */
export const TabAddress = tagged_union('kind', [
	FileTabAddress,
	ChatTabAddress,
	TerminalTabAddress,
	ViewTabAddress
]);
export type TabAddress = Infer<typeof TabAddress>;

/**
 * Input for `tab_open`: what to open in a tab of `group` (the active group
 * when omitted) — a preview unless `permanent` — and, for a markdown file, a
 * heading to reveal.
 */
export const TabOpenInput = object({
	tab: TabAddress,
	group: optional(Uuid),
	permanent: optional(boolean),
	fragment: optional(string)
});
export type TabOpenInput = Infer<typeof TabOpenInput>;

/** Input for the intents that act on one tab: its address, in `group` (the active group when omitted). */
export const TabInput = object({ tab: TabAddress, group: optional(Uuid) });
export type TabInput = Infer<typeof TabInput>;

/**
 * Input for `file_save`: the file tab whose file to save, in `group` — the
 * active group, and its selected tab, when omitted.
 */
export const FileSaveInput = optional(
	object({ tab: optional(FileTabAddress), group: optional(Uuid) })
);
export type FileSaveInput = Infer<typeof FileSaveInput>;

/**
 * Output for `file_save`: `saved`; `not_saved` — refused or failed, a
 * conflict pointing at its notice (the view says why); or `no_file` — no
 * such file tab, or none an editing view shows (an image's, audio's).
 */
export const FileSaveOutput = object({ result: literals(['saved', 'not_saved', 'no_file']) });
export type FileSaveOutput = Infer<typeof FileSaveOutput>;

/**
 * Output for `tab_select`, `tab_pin`, `markdown_mode_set`, and
 * `file_compare_set`: whether a tab with the address was there to act on.
 */
export const TabFoundOutput = object({ found: boolean });
export type TabFoundOutput = Infer<typeof TabFoundOutput>;

/**
 * Input for `markdown_mode_set`: the tab, in `group` (the active group when
 * omitted), and the markdown view mode to show its file in.
 */
export const MarkdownModeSetInput = object({
	tab: TabAddress,
	group: optional(Uuid),
	mode: MarkdownViewMode
});
export type MarkdownModeSetInput = Infer<typeof MarkdownModeSetInput>;

/**
 * Input for `file_compare_set`: the tab, in `group` (the active group when
 * omitted), and what to compare its file's content against — `'disk'` for
 * the version on disk, a history entry's id for that entry — or `null` to
 * stop comparing. The diff shows once the content is loaded
 * (`EditorTab.comparing`).
 */
export const FileCompareSetInput = object({
	tab: TabAddress,
	group: optional(Uuid),
	base: nullable(DiskfileCompareBase)
});
export type FileCompareSetInput = Infer<typeof FileCompareSetInput>;

/**
 * Output for `tab_close`: `closed`, or `asking` — the file has a draft, so
 * the close dialog asks first — or `no_tab`.
 */
export const TabCloseOutput = object({ result: literals(['closed', 'asking', 'no_tab']) });
export type TabCloseOutput = Infer<typeof TabCloseOutput>;

/**
 * Input for `tab_move`: the tab to move, in `group` (the active group when
 * omitted), and the tab it moves in front of (`null` for the end) — by
 * address, so an entry replayed later can't hit whatever tab came to sit at
 * an index — in `to_group` (another group of the workspace) when given,
 * else in its own.
 */
export const TabMoveInput = object({
	tab: TabAddress,
	before: nullable(TabAddress),
	group: optional(Uuid),
	to_group: optional(Uuid)
});
export type TabMoveInput = Infer<typeof TabMoveInput>;

/**
 * Output for `tab_move`: whether the tab moved — within its group, both
 * tabs there and the order changed; to another, the tab there now.
 */
export const TabMoveOutput = object({ moved: boolean });
export type TabMoveOutput = Infer<typeof TabMoveOutput>;

/**
 * Input for `group_split`: the group to split (the active group when
 * omitted), and the tab to show in the new group (the group's selected tab
 * when omitted).
 */
export const GroupSplitInput = optional(
	object({ group: optional(Uuid), tab: optional(TabAddress) })
);
export type GroupSplitInput = Infer<typeof GroupSplitInput>;

/** Output for `group_split`: the new group's id, `null` when there was no such group or tab. */
export const GroupSplitOutput = object({ group: nullable(Uuid) });
export type GroupSplitOutput = Infer<typeof GroupSplitOutput>;

/**
 * Input for `group_focus`: the group, by its id or by its place in the row
 * from the left (`0` the first) — exactly one of the two.
 */
export const GroupFocusInput = object({
	group: optional(Uuid),
	index: optional(pipe(number, integer, min_value(0)))
});
export type GroupFocusInput = Infer<typeof GroupFocusInput>;

/** Output for `group_focus`: whether the group was there to focus. */
export const GroupFoundOutput = object({ found: boolean });
export type GroupFoundOutput = Infer<typeof GroupFoundOutput>;

/**
 * Input for `group_resize`: the group, and its share of the editor area's
 * width, a fraction — the group on its right gives or takes the difference.
 */
export const GroupResizeInput = object({ group: Uuid, size: number });
export type GroupResizeInput = Infer<typeof GroupResizeInput>;

/**
 * Output for `group_resize`: the share the group took, after clamping —
 * `null` for a group that isn't there or has no group on its right.
 */
export const GroupResizeOutput = object({ size: nullable(number) });
export type GroupResizeOutput = Infer<typeof GroupResizeOutput>;

/** Input for `tab_reopen_closed`: the group (the active group when omitted). */
export const TabGroupInput = optional(object({ group: optional(Uuid) }));
export type TabGroupInput = Infer<typeof TabGroupInput>;

/**
 * Input for `tab_close`: the tab, and its group by id, the active one when
 * omitted. Optional — omit the tab to close the group's selected one (the
 * close chord).
 */
export const TabCloseInput = optional(object({ tab: optional(TabAddress), group: optional(Uuid) }));
export type TabCloseInput = Infer<typeof TabCloseInput>;

/**
 * Output for `tab_reopen_closed`: the address of the tab it selected, `null`
 * when there was nothing to do.
 */
export const TabAddressOutput = object({ tab: nullable(TabAddress) });
export type TabAddressOutput = Infer<typeof TabAddressOutput>;

/**
 * The close dialog's answers: `save` the draft then close, `discard` it and
 * close, `keep` it and close (a file whose project isn't open, so it can't be
 * saved), or `cancel` — keep the tab open.
 */
export const TabCloseChoice = literals(['save', 'discard', 'keep', 'cancel']);
export type TabCloseChoice = Infer<typeof TabCloseChoice>;

/** Input for `tab_close_resolve`: the asked-about tab, in `group` (the active group when omitted), and the answer. */
export const TabCloseResolveInput = object({
	tab: TabAddress,
	group: optional(Uuid),
	choice: TabCloseChoice
});
export type TabCloseResolveInput = Infer<typeof TabCloseResolveInput>;

/**
 * Output for `tab_close_resolve`: `closed`, `kept_open` (cancelled, or the
 * question was cancelled while a save was in flight), or `not_asked` — no
 * close is waiting on that tab. A failed save is the call's error:
 * `conflict` (data `{reason: 'disk_changed'}`) when the file changed on
 * disk, else `internal_error`.
 */
export const TabCloseResolveOutput = object({
	result: literals(['closed', 'kept_open', 'not_asked'])
});
export type TabCloseResolveOutput = Infer<typeof TabCloseResolveOutput>;

/**
 * A frame pane a splitter resizes: the sidebar on the left, the auxbar on
 * the right — each by its width — and the panel below the main area, by its
 * height.
 */
export const PaneName = literals(['sidebar', 'auxbar', 'panel']);
export type PaneName = Infer<typeof PaneName>;

/**
 * Input for `pane_resize`: the pane and its size in CSS pixels — a side
 * pane's width, the panel's height — clamped to the pane's bounds
 * (`PANE_SIZES`).
 */
export const PaneResizeInput = object({ pane: PaneName, size: number });
export type PaneResizeInput = Infer<typeof PaneResizeInput>;

/** Output for `pane_resize`: the size the pane took, after clamping. */
export const PaneResizeOutput = object({ size: number });
export type PaneResizeOutput = Infer<typeof PaneResizeOutput>;

/** Input for the intents that address one panel terminal by its cell's id. */
export const TerminalIdInput = object({ id: Uuid });
export type TerminalIdInput = Infer<typeof TerminalIdInput>;

/** Output for `terminal_select`, `terminal_restart`, `terminal_remove`, and `terminal_move`: whether the terminal was found. */
export const TerminalFoundOutput = object({ found: boolean });
export type TerminalFoundOutput = Infer<typeof TerminalFoundOutput>;

/**
 * Input for `terminal_open`: the folder the shell starts in, absolute —
 * omitted, the active project's focused repo, else its root, else the
 * daemon's own folder.
 */
export const TerminalOpenInput = optional(
	object({
		cwd: optional(pipe(string, message(check(is_path_absolute), 'cwd must be an absolute path')))
	})
);
export type TerminalOpenInput = Infer<typeof TerminalOpenInput>;

/** Where `terminal_move` puts a terminal: the panel, or a tab of the editor area. */
export const TerminalPlace = literals(['panel', 'editor']);
export type TerminalPlace = Infer<typeof TerminalPlace>;

/**
 * Input for `terminal_move`: the terminal, by its cell's id, and where it
 * goes — for `editor`, a tab of `group` (the active group when omitted).
 */
export const TerminalMoveInput = object({ id: Uuid, to: TerminalPlace, group: optional(Uuid) });
export type TerminalMoveInput = Infer<typeof TerminalMoveInput>;

/** Output for `terminal_open` and `terminal_preset_run`: the panel terminal's cell id, `null` for an unknown preset. */
export const TerminalOpenOutput = object({ id: nullable(Uuid) });
export type TerminalOpenOutput = Infer<typeof TerminalOpenOutput>;

/** Input for `terminal_preset_run`: the preset, by its id. */
export const TerminalPresetRunInput = object({ preset_id: Uuid });
export type TerminalPresetRunInput = Infer<typeof TerminalPresetRunInput>;

/** Input for `diff_split_toggle`. Optional — omit it to toggle, pass `{split}` to set. */
export const DiffSplitToggleInput = optional(object({ split: optional(boolean) }));
export type DiffSplitToggleInput = Infer<typeof DiffSplitToggleInput>;

/** Output for `diff_split_toggle`: whether diffs show side by side now. */
export const DiffSplitToggleOutput = object({ split: boolean });
export type DiffSplitToggleOutput = Infer<typeof DiffSplitToggleOutput>;

/** Input for `provider_load_status`. */
export const ProviderLoadStatusInput = object({
	provider_name: ProviderName,
	reload: with_default(boolean, true)
});
export type ProviderLoadStatusInput = Infer<typeof ProviderLoadStatusInput>;

/** Output for `provider_load_status`. */
export const ProviderLoadStatusOutput = object({
	status: ProviderStatus
});
export type ProviderLoadStatusOutput = Infer<typeof ProviderLoadStatusOutput>;

/** Input for `terminal_create`. */
export const TerminalCreateInput = object({
	/**
	 * The program to run; absent, the user's shell — the daemon's `$SHELL`
	 * when absolute, else `sh`.
	 */
	command: optional(string),
	args: with_default_fn(array(string), () => []),
	/** The working directory — absolute, never resolved against the daemon's own. */
	cwd: optional(pipe(string, message(check(is_path_absolute), 'cwd must be an absolute path'))),
	/** What the client calls the terminal, which the daemon keeps and lists (`session_load`). */
	display: optional(TerminalDisplay)
});
export type TerminalCreateInput = Infer<typeof TerminalCreateInput>;

/** Output for `terminal_create`. */
export const TerminalCreateOutput = object({
	terminal_id: Uuid
});
export type TerminalCreateOutput = Infer<typeof TerminalCreateOutput>;

/** Input for `terminal_data_send`. */
export const TerminalDataSendInput = object({
	terminal_id: meta(Uuid, { id_access: { kind: 'own', grain: 'account' } }),
	data: string
});
export type TerminalDataSendInput = Infer<typeof TerminalDataSendInput>;

/** Input for `terminal_data` (backend → frontend stdout/stderr stream). */
export const TerminalDataInput = object({
	terminal_id: Uuid,
	data: string,
	/**
	 * Bytes of output (`data` as UTF-8) the terminal has sent in total, this
	 * chunk included — the backend's count, echoed back by `terminal_ack`.
	 */
	sent_bytes: pipe(number, safe_integer, min_value(0))
});
export type TerminalDataInput = Infer<typeof TerminalDataInput>;

/** Input for `terminal_ack`. */
export const TerminalAckInput = object({
	terminal_id: meta(Uuid, { id_access: { kind: 'own', grain: 'account' } }),
	/**
	 * The `sent_bytes` of the last `terminal_data` the client finished with.
	 * Cumulative: the backend keeps the highest it has seen from a connection.
	 */
	bytes: pipe(number, safe_integer, min_value(0))
});
export type TerminalAckInput = Infer<typeof TerminalAckInput>;

/**
 * A terminal dimension (`cols` / `rows`) — the `u16` range of a PTY
 * `winsize`, minus zero.
 */
export const TerminalDimension = pipe(number, integer, min_value(1), max_value(65_535));
export type TerminalDimension = Infer<typeof TerminalDimension>;

/** Input for `terminal_resize`. */
export const TerminalResizeInput = object({
	terminal_id: meta(Uuid, { id_access: { kind: 'own', grain: 'account' } }),
	cols: TerminalDimension,
	rows: TerminalDimension
});
export type TerminalResizeInput = Infer<typeof TerminalResizeInput>;

/** A signal `terminal_close` can send. */
export const TerminalCloseSignal = literals(['SIGTERM', 'SIGKILL']);
export type TerminalCloseSignal = Infer<typeof TerminalCloseSignal>;

/** Input for `terminal_close`. */
export const TerminalCloseInput = object({
	terminal_id: meta(Uuid, { id_access: { kind: 'own', grain: 'account' } }),
	signal: with_default(TerminalCloseSignal, 'SIGTERM')
});
export type TerminalCloseInput = Infer<typeof TerminalCloseInput>;

/** Output for `terminal_close`. */
export const TerminalCloseOutput = object({
	exit_code: nullable(number)
});
export type TerminalCloseOutput = Infer<typeof TerminalCloseOutput>;

/** Input for `terminal_exited`. */
export const TerminalExitedInput = object({
	terminal_id: Uuid,
	exit_code: nullable(number)
});
export type TerminalExitedInput = Infer<typeof TerminalExitedInput>;

/** Input for `project_open`: a file or directory, in the project to open. */
export const ProjectOpenInput = object({
	path: DiskfilePath,
	/**
	 * Registry entry dirs to focus once the open lands, beyond the path's own —
	 * a reopen restores a project's whole focus in one call. Each lands or is
	 * refused alone (`ProjectOpenOutput.refused`).
	 */
	focus: optional(array(DiskfileDirectoryPath))
});
export type ProjectOpenInput = Infer<typeof ProjectOpenInput>;

/**
 * A requested focus of `project_open` that didn't land, with the code
 * `repo_focus` would refuse it with: `repo_not_in_project`,
 * `repo_not_present` (missing, refused, or gone or replaced by a file since
 * the resolve),
 * `project_not_registry` (a checkout's or plain directory's root is its one
 * focus), `permission_denied`, or `repo_index_failed` (unlistable otherwise —
 * the one a later open may get past).
 */
export const ProjectFocusRefusal = object({
	dir: DiskfileDirectoryPath,
	reason: string
});
export type ProjectFocusRefusal = Infer<typeof ProjectFocusRefusal>;

/** Output for `project_open`. */
export const ProjectOpenOutput = object({
	project: ProjectInfoJson,
	/** The directory the open focused, or `null` — a registry's root, or a directory in no entry. */
	focus: nullable(DiskfileDirectoryPath),
	/** The index of every filer of the project: the root's and each focused directory's. */
	files: SnapshotFiles,
	watch_status: ProjectWatchStatus,
	/** Each requested `focus` that didn't land. */
	refused: array(ProjectFocusRefusal),
	/**
	 * Whether this open created the project, rather than merging into one
	 * already open — a client that closed the project while its open was in
	 * flight closes it again only when its own open created it.
	 */
	opened: boolean
});
export type ProjectOpenOutput = Infer<typeof ProjectOpenOutput>;

/** Input for `project_close`. */
export const ProjectCloseInput = object({
	root: DiskfileDirectoryPath
});
export type ProjectCloseInput = Infer<typeof ProjectCloseInput>;

/** Output for `project_close`: the close's rev, the closed project's last. */
export const ProjectCloseOutput = object({
	rev: ProjectRev
});
export type ProjectCloseOutput = Infer<typeof ProjectCloseOutput>;

/**
 * Input for `repo_focus`: a registry entry of an open project, by the
 * project's `root` and the entry's `dir` as the project reports them.
 */
export const RepoFocusInput = object({
	root: DiskfileDirectoryPath,
	dir: DiskfileDirectoryPath
});
export type RepoFocusInput = Infer<typeof RepoFocusInput>;

/** Output for `repo_focus`. */
export const RepoFocusOutput = object({
	project: ProjectInfoJson,
	/** The focused repo's index alone — the rest of the project is the client's already. */
	files: SnapshotFiles,
	/** Over every indexed directory of the project, as `project_open`'s. */
	watch_status: ProjectWatchStatus
});
export type RepoFocusOutput = Infer<typeof RepoFocusOutput>;

/** Input for `repo_unfocus`: a registry entry of an open project, as for `repo_focus`. */
export const RepoUnfocusInput = object({
	root: DiskfileDirectoryPath,
	dir: DiskfileDirectoryPath
});
export type RepoUnfocusInput = Infer<typeof RepoUnfocusInput>;

/** Output for `repo_unfocus`: the project as the unfocus left it. */
export const RepoUnfocusOutput = object({
	project: ProjectInfoJson
});
export type RepoUnfocusOutput = Infer<typeof RepoUnfocusOutput>;

/** Input for `project_status`: an open registry's or checkout's root. */
export const ProjectStatusInput = object({
	root: DiskfileDirectoryPath,
	/** Re-probe every polled present entry now, not only the stale ones. */
	refresh: optional(boolean),
	/** One entry alone, by key: only it is stamped, probed, and reported; a refused entry's key answers none. */
	key: optional(string)
});
export type ProjectStatusInput = Infer<typeof ProjectStatusInput>;

/** Where an entry's status stands. */
export const RepoStatusState = literals(['pending', 'ok', 'failed', 'missing', 'not_a_repo']);
export type RepoStatusState = Infer<typeof RepoStatusState>;

/** A branch's relation to origin: the counts where they mean something. */
export const RepoRelationJson = object({
	kind: literals([
		'in_sync',
		'ahead',
		'behind',
		'diverged',
		'shallow',
		'gone',
		'unmapped',
		'untracked'
	]),
	ahead: safe_integer,
	behind: safe_integer
});
export type RepoRelationJson = Infer<typeof RepoRelationJson>;

/**
 * A registry entry's or checkout project's tier-1 git status, from local
 * refs — twin of `RepoStatusInfo`.
 */
export const RepoStatusJson = object({
	/** The entry's key in its registry table; a checkout's, its root's name. */
	key: string,
	state: RepoStatusState,
	/** Whether a probe of it is in flight. */
	probing: boolean,
	/** When the status was read (unix ms); null while pending. */
	probed_at: nullable(safe_integer),
	/** The branch the checkout is on; null when detached or not read. */
	branch: nullable(string),
	detached: boolean,
	/** Whether it's on the branch the entry follows; null when it follows none, as a checkout does. */
	on_branch: nullable(boolean),
	uncommitted: object({
		staged: safe_integer,
		unstaged: safe_integer,
		untracked: safe_integer,
		conflicted: safe_integer
	}),
	/** An operation stopped mid-way (`rebase`, `cherry_pick`, …). */
	in_progress: nullable(string),
	/**
	 * The followed branch's relation to origin, when compared; a checkout's,
	 * its branch's to its upstream (`untracked` with none), null when detached.
	 */
	followed: nullable(RepoRelationJson),
	stashes: safe_integer,
	/** The newest fetch's time (unix seconds). */
	fetched_at: nullable(safe_integer),
	/**
	 * Why `repos sync` would leave it to a person, by kind — but the primary
	 * checkout's operation, which `in_progress` says. Empty for a checkout,
	 * which has no entry to judge it against, and whose `in_progress` is null.
	 */
	needs_human: array(string),
	/** What failed, for a failed probe. */
	error: nullable(string)
});
export type RepoStatusJson = Infer<typeof RepoStatusJson>;

/** Output for `project_status`: every entry but the refused, in registry order; a checkout's one. */
export const ProjectStatusOutput = object({
	entries: array(RepoStatusJson)
});
export type ProjectStatusOutput = Infer<typeof ProjectStatusOutput>;

/**
 * Input for `repo_files`: a focused directory of an open project — a
 * registry's focused entry, or a checkout's or plain directory's root.
 */
export const RepoFilesInput = object({
	root: DiskfileDirectoryPath,
	dir: DiskfileDirectoryPath
});
export type RepoFilesInput = Infer<typeof RepoFilesInput>;

/** Output for `repo_files`. */
export const RepoFilesOutput = object({
	/** The focused repo's index. */
	files: SnapshotFiles,
	/** Over every indexed directory of the project, as `project_open`'s. */
	watch_status: ProjectWatchStatus,
	/**
	 * The project's rev when the index was read — at or after the focus it
	 * read, so a client holding a later focus of the repo drops a read of an
	 * earlier one.
	 */
	rev: ProjectRev
});
export type RepoFilesOutput = Infer<typeof RepoFilesOutput>;

/** Output for `project_list`. */
export const ProjectListOutput = object({
	projects: array(ProjectInfoJson)
});
export type ProjectListOutput = Infer<typeof ProjectListOutput>;

/**
 * Input for `project_changed`: a project newly `open`, `close`d, or an
 * `update` to an open one — a focus added or dropped, or its registry's
 * entries resolved again.
 */
export const ProjectChangedInput = object({
	type: literals(['open', 'update', 'close']),
	project: ProjectInfoJson
});
export type ProjectChangedInput = Infer<typeof ProjectChangedInput>;

// -- Action specs -----------------------------------------------------------

export const ping_action_spec = {
	method: 'ping',
	kind: 'request_response',
	initiator: 'both',
	auth: { account: 'none', actor: 'none' },
	side_effects: false,
	input: fuz_void,
	output: PingOutput,
	async: true,
	rate_limit: 'ip',
	description: 'Health check — echoes the request ID back to the caller.'
} satisfies RequestResponseActionSpec;

export const session_load_action_spec = {
	method: 'session_load',
	kind: 'request_response',
	// TODO @api is this actually a good restriction to have?
	// or should the server be calling actions internally too?
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: false,
	input: fuz_void,
	output: SessionLoadOutput,
	async: true,
	description:
		'Load the session snapshot (files, projects, terminals, jobs, provider status) — at boot and after each reconnect, to resync.'
} satisfies RequestResponseActionSpec;

export const filer_change_action_spec = {
	method: 'filer_change',
	kind: 'remote_notification',
	initiator: 'backend',
	auth: null,
	side_effects: true,
	input: FilerChangeInput,
	output: fuz_void,
	async: true,
	description:
		"Notifies the frontend of a file system change detected by the watcher. Carries the file's metadata, not its contents — a client holding them reads them again (`diskfile_read`)."
} satisfies RemoteNotificationActionSpec;

export const diskfile_read_action_spec = {
	method: 'diskfile_read',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: false,
	input: DiskfileReadInput,
	output: DiskfileReadOutput,
	async: true,
	description:
		"Read a file's contents as text, with their `hash`, its size, and timestamps. Any regular file in scope, except in a credential directory or a `.zzz` directory other than the app dir (`forbidden` / `protected_dir_not_allowed`); one over the size limit or not UTF-8 has `contents: null` and an `unloaded_reason`."
} satisfies RequestResponseActionSpec;

export const diskfile_update_action_spec = {
	method: 'diskfile_update',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: DiskfileUpdateInput,
	output: DiskfileUpdateOutput,
	async: true,
	description:
		"Write new content to a file on disk, returning the written bytes' `hash`. With `expected_hash` (a `diskfile_read` `hash`), only if the file still holds those bytes — else `conflict` (`disk_changed`), nothing written."
} satisfies RequestResponseActionSpec;

export const diskfile_create_action_spec = {
	method: 'diskfile_create',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: DiskfileCreateInput,
	output: literal(null),
	async: true,
	description:
		'Create a new file on disk, failing with `conflict` (`already_exists`) if the path is taken — never overwrites.'
} satisfies RequestResponseActionSpec;

export const diskfile_delete_action_spec = {
	method: 'diskfile_delete',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: DiskfileDeleteInput,
	output: literal(null),
	async: true,
	description: 'Delete a file from disk.'
} satisfies RequestResponseActionSpec;

export const diskfile_rename_action_spec = {
	method: 'diskfile_rename',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: DiskfileRenameInput,
	output: DiskfileRenameOutput,
	async: true,
	description:
		'Rename a file within its directory, carrying its companions (each transcript sidecar named for it), never replacing anything — `conflict` (`already_exists`) when a new name is taken, (`job_on_file`) while a job works on the file.'
} satisfies RequestResponseActionSpec;

export const directory_create_action_spec = {
	method: 'directory_create',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: DirectoryCreateInput,
	output: literal(null),
	async: true,
	description:
		'Create a new directory on disk, and any missing parents, failing with `conflict` (`already_exists`) if the path is taken — never reuses an existing one.'
} satisfies RequestResponseActionSpec;

export const media_finalize_action_spec = {
	method: 'media_finalize',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: MediaFinalizeInput,
	output: MediaFinalizeOutput,
	async: true,
	description:
		'Rewrite a recorded media file in place so its header has a duration and a seek index (an `ffmpeg` stream copy, nothing re-encoded). The container comes from the extension: WebM, Matroska, Ogg, MP4, MP3, WAV, FLAC, or AAC.'
} satisfies RequestResponseActionSpec;

export const transcription_create_action_spec = {
	method: 'transcription_create',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: TranscriptionCreateInput,
	output: TranscriptionCreateOutput,
	async: true,
	description:
		"Queue a transcription of an audio file by the local speech model, and return its job. The transcript is written beside the file as `<name>.<model>.transcript.json`; fails with `conflict` (`already_exists`) if that model's transcript is already there."
} satisfies RequestResponseActionSpec;

export const transcription_progress_action_spec = {
	method: 'transcription_progress',
	kind: 'remote_notification',
	initiator: 'backend',
	auth: null,
	side_effects: true,
	input: TranscriptionProgressInput,
	output: fuz_void,
	async: true,
	description:
		'Segments a running transcription just decoded — a preview; the transcript file is written when the job succeeds.'
} satisfies RemoteNotificationActionSpec;

export const job_cancel_action_spec = {
	method: 'job_cancel',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: JobCancelInput,
	output: literal(null),
	async: true,
	description:
		'Cancel a job: a queued one never starts, the running one is stopped. A job that is already over is left as it is.'
} satisfies RequestResponseActionSpec;

export const workspace_load_action_spec = {
	method: 'workspace_load',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: false,
	input: WorkspaceLoadInput,
	output: WorkspaceLoadOutput,
	async: true,
	description:
		"Load the account's saved workspace at a project's root (`null` for the window with no project open): its snapshot and version, or `null` when none is saved."
} satisfies RequestResponseActionSpec;

export const workspace_save_action_spec = {
	method: 'workspace_save',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: WorkspaceSaveInput,
	output: literal(null),
	async: true,
	description:
		"Save the account's workspace at a project's root, replacing the one saved there — the last save wins."
} satisfies RequestResponseActionSpec;

export const job_changed_action_spec = {
	method: 'job_changed',
	kind: 'remote_notification',
	initiator: 'backend',
	auth: null,
	side_effects: true,
	input: JobChangedInput,
	output: fuz_void,
	async: true,
	description: 'A job was queued, started, progressed, or finished — its full current state.'
} satisfies RemoteNotificationActionSpec;

export const completion_create_action_spec = {
	method: 'completion_create',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: CompletionCreateInput,
	output: CompletionCreateOutput,
	async: true,
	streams: 'completion_progress',
	description: 'Start an AI completion request, optionally with a progress token for streaming.'
} satisfies RequestResponseActionSpec;

export const completion_progress_action_spec = {
	method: 'completion_progress',
	kind: 'remote_notification',
	initiator: 'backend',
	auth: null,
	side_effects: true,
	input: CompletionProgressInput,
	output: fuz_void,
	async: true,
	description: 'Streams a completion chunk to the frontend during a streaming AI response.'
} satisfies RemoteNotificationActionSpec;

export const palette_toggle_action_spec = {
	method: 'palette_toggle',
	kind: 'local_call',
	label: 'toggle the command palette',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: UiToggleInput,
	output: UiToggleOutput,
	async: false,
	version: 1,
	history: 'none',
	description: 'Toggle or set the visibility of the command palette.'
} satisfies IntentActionSpec;

export const nav_toggle_action_spec = {
	method: 'nav_toggle',
	kind: 'local_call',
	label: 'toggle the nav',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: UiToggleInput,
	output: UiToggleOutput,
	async: false,
	version: 1,
	history: 'layout',
	description: "Toggle or set the visibility of the nav, the frame's icon rail."
} satisfies IntentActionSpec;

export const sidebar_toggle_action_spec = {
	method: 'sidebar_toggle',
	kind: 'local_call',
	label: 'toggle the sidebar',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: SidebarToggleInput,
	output: SidebarToggleOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		"Toggle or set the visibility of the sidebar, the frame's left pane, or show a view in it — a view it shows already hides it."
} satisfies IntentActionSpec;

export const auxbar_toggle_action_spec = {
	method: 'auxbar_toggle',
	kind: 'local_call',
	label: 'toggle the auxbar',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: UiToggleInput,
	output: UiToggleOutput,
	async: false,
	version: 1,
	history: 'layout',
	description: "Toggle or set the visibility of the auxbar, the frame's right pane."
} satisfies IntentActionSpec;

export const panel_toggle_action_spec = {
	method: 'panel_toggle',
	kind: 'local_call',
	label: 'toggle the panel',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: UiToggleInput,
	output: UiToggleOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		"Toggle or set the visibility of the panel, the frame's bottom pane, where the terminals are."
} satisfies IntentActionSpec;

export const terminal_toggle_action_spec = {
	method: 'terminal_toggle',
	kind: 'local_call',
	label: 'toggle the terminal',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: UiToggleInput,
	output: UiToggleOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		'Show the panel with its active terminal focused (a new one if there is none), or hide the panel — omitted, it hides when a panel terminal has focus, as VS Code toggles its terminal.'
} satisfies IntentActionSpec;

export const terminal_open_action_spec = {
	method: 'terminal_open',
	kind: 'local_call',
	label: 'open a new terminal',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TerminalOpenInput,
	output: TerminalOpenOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		"Start a shell in a new panel terminal and focus it — by default in the active project's focused repo, else its root."
} satisfies IntentActionSpec;

export const terminal_preset_run_action_spec = {
	method: 'terminal_preset_run',
	kind: 'local_call',
	label: 'run a terminal preset',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TerminalPresetRunInput,
	output: TerminalOpenOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		"Run a preset as the panel's terminal named for it: focus it if it's running, restart it if it ended, else start it."
} satisfies IntentActionSpec;

export const terminal_select_action_spec = {
	method: 'terminal_select',
	kind: 'local_call',
	label: 'show a terminal',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TerminalIdInput,
	output: TerminalFoundOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		"Make a panel terminal the active one, showing the panel, and focus it — one the panel lists, the window's project's or no project's."
} satisfies IntentActionSpec;

export const terminal_restart_action_spec = {
	method: 'terminal_restart',
	kind: 'local_call',
	label: 'restart a terminal',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TerminalIdInput,
	output: TerminalFoundOutput,
	async: true,
	version: 1,
	history: 'none',
	description:
		"Close a terminal's process if it's running, then start its command again in a fresh process."
} satisfies IntentActionSpec;

export const terminal_remove_action_spec = {
	method: 'terminal_remove',
	kind: 'local_call',
	label: 'remove a terminal',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TerminalIdInput,
	output: TerminalFoundOutput,
	async: true,
	version: 1,
	history: 'none',
	description:
		"Close a terminal's process if it's running, then remove it — from the panel, or its editor tab closing — kept if the close fails, so the process stays reachable."
} satisfies IntentActionSpec;

export const file_save_action_spec = {
	method: 'file_save',
	kind: 'local_call',
	label: 'save the file',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: FileSaveInput,
	output: FileSaveOutput,
	async: true,
	version: 1,
	history: 'none',
	description:
		"Save a file tab's edits to disk (the active group's selected tab by default) — a change on disk since the edit blocks it, the tab's conflict notice taking the focus."
} satisfies IntentActionSpec;

export const terminal_move_action_spec = {
	method: 'terminal_move',
	kind: 'local_call',
	label: 'move a terminal',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TerminalMoveInput,
	output: TerminalFoundOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		'Move a terminal between the panel and an editor tab, its one view, and focus it — to the editor, a tab of the group (the active one by default); to the panel, its tab closed and the panel showing it.'
} satisfies IntentActionSpec;

export const pane_resize_action_spec = {
	method: 'pane_resize',
	kind: 'local_call',
	label: 'resize a pane',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: PaneResizeInput,
	output: PaneResizeOutput,
	async: false,
	version: 2,
	history: 'layout',
	description:
		"Set the size of one of the frame's panes — a side pane's width, the panel's height — clamped to its bounds; a splitter's drag ends in one call."
} satisfies IntentActionSpec;

export const diff_split_toggle_action_spec = {
	method: 'diff_split_toggle',
	kind: 'local_call',
	label: 'show diffs side by side or in one column',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: DiffSplitToggleInput,
	output: DiffSplitToggleOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		'Show diffs with the two versions side by side, or as one column of changes — a preference every diff shares.'
} satisfies IntentActionSpec;

export const tab_open_action_spec = {
	method: 'tab_open',
	kind: 'local_call',
	label: 'open a tab',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TabOpenInput,
	output: fuz_void,
	async: false,
	version: 4,
	history: 'navigation',
	description:
		"Open a file, chat, terminal, or view in a tab of a group (the active one by default) and select it: a preview tab, which the next preview replaces, unless `permanent` — a terminal's always permanent, moved from the panel or another group. An address already in a tab there selects that tab; a view with an `id` of the wrong form refuses, while a missing chat, terminal, prompt, model, or provider opens a tab saying so."
} satisfies IntentActionSpec;

export const tab_select_action_spec = {
	method: 'tab_select',
	kind: 'local_call',
	label: 'select a tab',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TabInput,
	output: TabFoundOutput,
	async: false,
	version: 4,
	history: 'navigation',
	description: 'Select a tab.'
} satisfies IntentActionSpec;

export const tab_pin_action_spec = {
	method: 'tab_pin',
	kind: 'local_call',
	label: 'keep the preview tab open',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TabInput,
	output: TabFoundOutput,
	async: false,
	version: 4,
	history: 'layout',
	description: 'Make a preview tab permanent, and select it.'
} satisfies IntentActionSpec;

export const tab_close_action_spec = {
	method: 'tab_close',
	kind: 'local_call',
	label: 'close the tab',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TabCloseInput,
	output: TabCloseOutput,
	async: false,
	version: 5,
	history: 'layout',
	description:
		"Close a tab, the selected one when omitted — or, for a file with a draft, ask first: save, don't save, or cancel."
} satisfies IntentActionSpec;

export const tab_move_action_spec = {
	method: 'tab_move',
	kind: 'local_call',
	label: 'move a tab',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TabMoveInput,
	output: TabMoveOutput,
	async: false,
	version: 5,
	history: 'layout',
	description:
		'Move a tab in front of another, or to the end — of its group, or of another group, where it opens with its view state (an address open there already selects that tab, closing this one); a group the move empties closes.'
} satisfies IntentActionSpec;

export const group_split_action_spec = {
	method: 'group_split',
	kind: 'local_call',
	label: 'split the editor right',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: GroupSplitInput,
	output: GroupSplitOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		"Split an editor group: a new group to its right, taking half its width, shows the tab (the selected one by default) — then in both, but for a terminal's, which moves — and becomes the active group; a group with no such tab doesn't split. A group closes with its last tab."
} satisfies IntentActionSpec;

export const group_focus_action_spec = {
	method: 'group_focus',
	kind: 'local_call',
	label: 'focus an editor group',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: GroupFocusInput,
	output: GroupFoundOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		'Make an editor group the active one — where tabs open and what the tab intents address by default — and focus its tab.'
} satisfies IntentActionSpec;

export const group_resize_action_spec = {
	method: 'group_resize',
	kind: 'local_call',
	label: 'resize an editor group',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: GroupResizeInput,
	output: GroupResizeOutput,
	async: false,
	version: 1,
	history: 'layout',
	description:
		"Set an editor group's share of the editor area's width, clamped so it and the group on its right keep a minimum; a splitter's drag ends in one call."
} satisfies IntentActionSpec;

export const tab_reopen_closed_action_spec = {
	method: 'tab_reopen_closed',
	kind: 'local_call',
	label: 'reopen the closed tab',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TabGroupInput,
	output: TabAddressOutput,
	async: false,
	version: 3,
	history: 'layout',
	description: 'Reopen the most recently closed tab of a group whose address is not open there.'
} satisfies IntentActionSpec;

export const diskfile_details_toggle_action_spec = {
	method: 'diskfile_details_toggle',
	kind: 'local_call',
	label: 'toggle the file details',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: UiToggleInput,
	output: UiToggleOutput,
	async: false,
	version: 1,
	history: 'layout',
	description: "Toggle or set the visibility of the file views' details drawer."
} satisfies IntentActionSpec;

export const explorer_mode_set_action_spec = {
	method: 'explorer_mode_set',
	kind: 'local_call',
	label: 'show the files as a list or a tree',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: ExplorerModeSetInput,
	output: fuz_void,
	async: false,
	version: 1,
	history: 'layout',
	description: 'Show the file explorer as a flat list or a folder tree.'
} satisfies IntentActionSpec;

export const file_reveal_action_spec = {
	method: 'file_reveal',
	kind: 'local_call',
	label: 'reveal the file in the tree',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: FileRevealInput,
	output: FileRevealOutput,
	async: false,
	version: 2,
	history: 'navigation',
	description:
		"Show the file explorer's tree in the sidebar and reveal a file or folder there: expand its folders and make its row active."
} satisfies IntentActionSpec;

export const markdown_mode_set_action_spec = {
	method: 'markdown_mode_set',
	kind: 'local_call',
	label: 'choose the markdown view',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: MarkdownModeSetInput,
	output: TabFoundOutput,
	async: false,
	version: 4,
	history: 'layout',
	description:
		"Choose how a markdown file's tab shows it: its source beside a preview, the preview alone, or the source alone. Kept by the tab, so another tab of the file keeps its own."
} satisfies IntentActionSpec;

export const file_compare_set_action_spec = {
	method: 'file_compare_set',
	kind: 'local_call',
	label: 'compare the file',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: FileCompareSetInput,
	output: TabFoundOutput,
	async: false,
	version: 4,
	history: 'layout',
	description:
		"Show a file's changes in its tab: a diff from its version on disk, or from an entry of its history, to the content being edited — or stop showing it."
} satisfies IntentActionSpec;

export const path_open_action_spec = {
	method: 'path_open',
	kind: 'local_call',
	label: 'open a path',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: PathOpenInput,
	output: PathOpenOutput,
	async: true,
	version: 2,
	history: 'navigation',
	description:
		'Open the project holding a path and make it the active one, then a file the open indexed in a tab of the active editor group.'
} satisfies IntentActionSpec;

export const file_rename_action_spec = {
	method: 'file_rename',
	kind: 'local_call',
	label: 'rename the file',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: FileRenameInput,
	output: FileRenameOutput,
	async: true,
	version: 1,
	history: 'none',
	description:
		"Rename a file within its folder (`diskfile_rename`, carrying its transcripts), its tab, draft, and file parts following — refused for a file that's saving, recording, or not on disk, and onto a name open here."
} satisfies IntentActionSpec;

export const project_activate_action_spec = {
	method: 'project_activate',
	kind: 'local_call',
	label: 'switch to the project',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: ProjectActivateInput,
	output: ProjectActivateOutput,
	async: false,
	version: 1,
	history: 'navigation',
	description: 'Make an open project, by its root, the active one.'
} satisfies IntentActionSpec;

export const view_show_action_spec = {
	method: 'view_show',
	kind: 'local_call',
	label: 'show a page',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: ViewShowInput,
	output: fuz_void,
	async: false,
	version: 7,
	history: 'navigation',
	description:
		'Show a page of the app in a tab of the active editor group — a prompt by its id, home only beside other tabs (an empty editor area shows it) — or go to a page outside the workbench (about, tabs). The URL follows the focused tab.'
} satisfies IntentActionSpec;

export const tab_close_resolve_action_spec = {
	method: 'tab_close_resolve',
	kind: 'local_call',
	label: 'answer the close dialog',
	initiator: 'frontend',
	auth: null,
	side_effects: true,
	input: TabCloseResolveInput,
	output: TabCloseResolveOutput,
	async: true,
	version: 4,
	history: 'none',
	description:
		"Answer the close dialog of a file's tab: save the draft and close, close without saving, close keeping the draft (a file whose project isn't open), or keep the tab."
} satisfies IntentActionSpec;

export const provider_load_status_action_spec = {
	method: 'provider_load_status',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: false,
	input: ProviderLoadStatusInput,
	output: ProviderLoadStatusOutput,
	async: true,
	description: 'Check the availability and status of an AI provider.'
} satisfies RequestResponseActionSpec;

export const terminal_create_action_spec = {
	method: 'terminal_create',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: TerminalCreateInput,
	output: TerminalCreateOutput,
	async: true,
	error_reasons: [ERROR_INVALID_PATH, ERROR_TERMINAL_COMMAND_NOT_FOUND],
	description:
		'Spawn a PTY process and return the terminal ID. With no `command` it runs the user’s shell (the daemon’s `$SHELL` when absolute and executable, else `sh`). A `cwd` must be absolute (`invalid_params` otherwise); a `command` that does not exist is `invalid_params` with `terminal_command_not_found`. The `cwd` and `display` are kept for `session_load` to list.'
} satisfies RequestResponseActionSpec;

export const terminal_data_send_action_spec = {
	method: 'terminal_data_send',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: TerminalDataSendInput,
	output: literal(null),
	async: true,
	description:
		'Send stdin bytes to a terminal. Fails with `not_found` when the caller has no live terminal with the id.'
} satisfies RequestResponseActionSpec;

export const terminal_data_action_spec = {
	method: 'terminal_data',
	kind: 'remote_notification',
	initiator: 'backend',
	auth: null,
	side_effects: true,
	input: TerminalDataInput,
	output: fuz_void,
	async: true,
	description: 'Stream stdout/stderr bytes from a terminal to the frontend.'
} satisfies RemoteNotificationActionSpec;

export const terminal_ack_action_spec = {
	method: 'terminal_ack',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: TerminalAckInput,
	output: literal(null),
	async: true,
	description:
		"Acknowledge a terminal's output up to a `terminal_data`'s `sent_bytes`. The backend stops reading a terminal whose output runs too far ahead of what an acknowledging WebSocket connection has taken, and resumes as acks arrive; connections that never acknowledge aren't waited for, and over HTTP the call does nothing. Fails with `not_found` when the caller has no live terminal with the id."
} satisfies RequestResponseActionSpec;

export const terminal_resize_action_spec = {
	method: 'terminal_resize',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: TerminalResizeInput,
	output: literal(null),
	async: true,
	description:
		'Update PTY dimensions for a terminal. Fails with `not_found` when the caller has no live terminal with the id.'
} satisfies RequestResponseActionSpec;

export const terminal_close_action_spec = {
	method: 'terminal_close',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: TerminalCloseInput,
	output: TerminalCloseOutput,
	async: true,
	description:
		'Kill a terminal process and return the exit code. Fails with `not_found` when the caller has no live terminal with the id.'
} satisfies RequestResponseActionSpec;

export const terminal_exited_action_spec = {
	method: 'terminal_exited',
	kind: 'remote_notification',
	initiator: 'backend',
	auth: null,
	side_effects: true,
	input: TerminalExitedInput,
	output: fuz_void,
	async: true,
	description: 'Notify the frontend that a terminal process exited naturally.'
} satisfies RemoteNotificationActionSpec;

export const project_open_action_spec = {
	method: 'project_open',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: ProjectOpenInput,
	output: ProjectOpenOutput,
	async: true,
	description:
		"Open the project holding a file or directory — a trusted `repos.toml`'s root found above it, else its git checkout, else the directory — adding the root to ScopedFs and focusing the repo holding the path, whose files are then indexed and watched (a registry's root alone is indexed at its top level). The root must be strictly inside the daemon's home directory or named by `ZZZ_ROOTS_OUTSIDE_HOME`, and never `/`, the home directory or an ancestor of it, a pseudo-filesystem, or a protected directory (`forbidden` / `root_not_allowed`, `root_outside_home`, `protected_dir_not_allowed`); an untrusted or unconfined registry refuses the open (`forbidden` / `registry_untrusted`, `registry_not_confined`), as does one that can't be read or doesn't parse (`invalid_params` / `registry_unreadable`, `registry_invalid`) or was replaced while it was checked (`conflict` / `registry_changed`, opening again reads the new one), or a walk that can't be bounded (`internal_error` / `bound_unusable`); a registry entry that escapes the root is refused alone, its reason on the entry. `focus` asks for more registry entries to focus in the same open, each landing or refused alone (`refused`, with the code `repo_focus` would refuse it with); the root or the path's own focus that can't be listed fails the open."
} satisfies RequestResponseActionSpec;

export const project_close_action_spec = {
	method: 'project_close',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: ProjectCloseInput,
	output: ProjectCloseOutput,
	async: true,
	description:
		'Close a project — stops the file watching no other open project keeps and removes its root from ScopedFs.'
} satisfies RequestResponseActionSpec;

export const project_list_action_spec = {
	method: 'project_list',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: false,
	input: fuz_void,
	output: ProjectListOutput,
	async: true,
	description: 'List all open projects.'
} satisfies RequestResponseActionSpec;

export const repo_focus_action_spec = {
	method: 'repo_focus',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: RepoFocusInput,
	output: RepoFocusOutput,
	async: true,
	description:
		"Focus a registry entry of an open project — its files are then indexed and watched, as opening a path in it would, without resolving the registry again — and notify `project_changed` `update`, returning that repo's files alone; idempotent. Refuses a root that isn't open (`invalid_params` / `project_not_open`), a project that isn't a registry (`project_not_registry`), a directory that's none of its entries (`repo_not_in_project`), and an entry not yet cloned or gone since (`not_found`), or refused (`forbidden`), as last resolved (`repo_not_present` — opening the project again resolves it); a repo that can't be listed otherwise fails as `project_open`'s focused directory does (`forbidden` / `permission_denied`), leaving the project as it was."
} satisfies RequestResponseActionSpec;

export const repo_unfocus_action_spec = {
	method: 'repo_unfocus',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: RepoUnfocusInput,
	output: RepoUnfocusOutput,
	async: true,
	description:
		"Drop a registry entry from an open project's focus — its file watching stops unless another open project keeps it, and its files leave the index — and notify `project_changed` `update`; idempotent, and a registry may keep no focus. Refuses a root that isn't open (`invalid_params` / `project_not_open`), a project that isn't a registry, whose root stays focused while it's open (`project_not_registry`), and a directory that's none of its entries (`repo_not_in_project`)."
} satisfies RequestResponseActionSpec;

export const project_status_action_spec = {
	method: 'project_status',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: false,
	input: ProjectStatusInput,
	output: ProjectStatusOutput,
	async: true,
	description:
		"The git status of an open project, from local refs (no fetch): each entry of a registry, or a checkout's one, keyed by its root's name — what's known now, with probes of the stale entries started, never awaited: poll while showing it and the statuses fill in. An entry is stale when its git dir's refs, HEAD, index, or stash moved, its focused checkout saw edits, it was never probed, `refresh` is set, or (one per poll) its status is a minute old. With `key`, that entry alone is stamped, probed, and reported — what a view showing one repo polls. Refuses a root that isn't open (`invalid_params` / `project_not_open`), a plain directory (`project_not_repo`), and a `key` that's none of its entries (`repo_not_in_project`)."
} satisfies RequestResponseActionSpec;

export const repo_files_action_spec = {
	method: 'repo_files',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: false,
	input: RepoFilesInput,
	output: RepoFilesOutput,
	async: true,
	description:
		"The index of a focused repo of an open project — what a client pulls for a focus another client made, which `project_changed` reports without its files. Refuses a root that isn't open (`invalid_params` / `project_not_open`) and a directory the project doesn't focus (`repo_not_focused`), rather than answering with no files, as an empty repo would. The check and the read see one state: a concurrent focus change lands wholly before or after."
} satisfies RequestResponseActionSpec;

export const project_changed_action_spec = {
	method: 'project_changed',
	kind: 'remote_notification',
	initiator: 'backend',
	auth: null,
	side_effects: true,
	input: ProjectChangedInput,
	output: fuz_void,
	async: true,
	description:
		'Notifies frontends when a project is opened, changed (a focus added or dropped, its registry resolved again), or closed.'
} satisfies RemoteNotificationActionSpec;

/**
 * The UI intents (`IntentActionSpec`), called through `app.intents`. Every
 * `local_call` spec belongs here.
 */
export const all_intent_specs: Array<IntentActionSpec> = [
	palette_toggle_action_spec,
	nav_toggle_action_spec,
	sidebar_toggle_action_spec,
	auxbar_toggle_action_spec,
	pane_resize_action_spec,
	panel_toggle_action_spec,
	terminal_toggle_action_spec,
	terminal_open_action_spec,
	terminal_preset_run_action_spec,
	terminal_select_action_spec,
	terminal_restart_action_spec,
	terminal_remove_action_spec,
	terminal_move_action_spec,
	file_save_action_spec,
	diff_split_toggle_action_spec,
	diskfile_details_toggle_action_spec,
	tab_open_action_spec,
	tab_select_action_spec,
	tab_pin_action_spec,
	tab_close_action_spec,
	tab_move_action_spec,
	tab_reopen_closed_action_spec,
	group_split_action_spec,
	group_focus_action_spec,
	group_resize_action_spec,
	explorer_mode_set_action_spec,
	file_reveal_action_spec,
	markdown_mode_set_action_spec,
	file_compare_set_action_spec,
	tab_close_resolve_action_spec,
	path_open_action_spec,
	project_activate_action_spec,
	view_show_action_spec,
	file_rename_action_spec
];

/**
 * Canonical action spec list — fuz_app's protocol actions (`heartbeat`,
 * `cancel`, `peer/ping`) plus zzz-owned specs. Single source of truth for codegen and
 * the frontend's registry (`Frontend.action_registry`); the Rust backend
 * registers its own specs, held to these by the cross-backend suites.
 *
 * Codegen keeps protocol actions out of the handler-driving surfaces, since
 * the dispatcher owns them (`is_protocol_action_method`). A new protocol
 * action needs no edit here — fuz_app's `protocol_action_specs` is the
 * canonical bundle.
 */
export const all_action_specs: Array<ActionSpecUnion> = [
	...protocol_action_specs,
	ping_action_spec,
	session_load_action_spec,
	filer_change_action_spec,
	diskfile_read_action_spec,
	diskfile_update_action_spec,
	diskfile_create_action_spec,
	diskfile_delete_action_spec,
	diskfile_rename_action_spec,
	directory_create_action_spec,
	media_finalize_action_spec,
	transcription_create_action_spec,
	transcription_progress_action_spec,
	job_cancel_action_spec,
	workspace_load_action_spec,
	workspace_save_action_spec,
	job_changed_action_spec,
	completion_create_action_spec,
	completion_progress_action_spec,
	...all_intent_specs,
	provider_load_status_action_spec,
	terminal_create_action_spec,
	terminal_data_send_action_spec,
	terminal_data_action_spec,
	terminal_ack_action_spec,
	terminal_resize_action_spec,
	terminal_close_action_spec,
	terminal_exited_action_spec,
	project_open_action_spec,
	project_close_action_spec,
	project_list_action_spec,
	repo_focus_action_spec,
	repo_unfocus_action_spec,
	repo_files_action_spec,
	project_status_action_spec,
	project_changed_action_spec
];
