# Files

Files from the disk to the editor: the app directory, what `ScopedFs`
allows, the read, save, create, rename, and byte paths, the frontend's
file pipeline (cells, drafts, history, conflicts), the views a file's tab
shows, and the explorer. Which directories can be roots, and the index and
watcher each root's filer keeps, are ./projects.md § Root scope and
§ Filer; tabs and groups are ./workbench.md § Tabs; the daemon's side of
each path (atomic writes, the compare-and-swap, the byte routes' gates) is
./backend.md § Design Decisions.

## The app directory

The app directory stores zzz's own files. Configured via `PUBLIC_ZZZ_DIR`
(default `.zzz`, relative to the daemon's working directory): `./.zzz` under
`cargo xtask dev`, `~/.zzz/.zzz` for the CLI's daemon, whose working directory
is the daemon home `~/.zzz/` (./development.md § The `zzz` CLI lists the
home's own files).

- `state/` — Persistent data (reserved — nothing writes it; domain state is in memory)
- `cache/` — Regenerable data, safe to delete: scratch for tool runs —
  unnamed temp files (unlinked as soon as they're created) and, during a
  transcription, a `.zzz-tmp-<uuid>/` directory removed when it ends
- `recordings/` — where the recordings page records: audio files and their transcript sidecars
- `run/` — Runtime ephemeral (the test binary's `daemon_token`)

It's a permanent `ScopedFs` root with its own filer, so the frontend can
read and write files there. A project or scoped-dir filer whose root contains the
app directory skips it by its full path (its own filer covers it), so a
custom-named app dir (say `data`) doesn't hide other `data/` folders.

The UI shows a path inside the app directory relative to it and any other
path absolute — including a file part's `path` attribute in the prompt XML
sent to models.

## ScopedFs

All filesystem access goes through `ScopedFs` (Rust:
`crates/zzz_server/src/scoped_fs.rs`): absolute paths only, validated
against the allowed roots with parent directories checked recursively,
symlinks rejected — zzz never follows one — and the protected directories
refused under every root.

The allowed roots are the permanent boot-time set — the app directory and
the scoped dirs (`PUBLIC_ZZZ_SCOPED_DIRS`, comma-separated) — plus one
runtime root per open project: its whole root, focused or not (a
registry's root is `~/dev`, every repo under it in scope). A path is
allowed when any root covers it, and removing a project's root never
touches a permanent root — so closing a project rooted at, nested in, or
containing the app directory or a scoped dir leaves the access those roots
grant intact. Which directories can be roots at all is ./projects.md
§ Root scope.

### Protected directories

The credential directories (`.ssh`, `.gnupg`, `.aws`, `.kube`, `.docker`,
`.password-store`) and any directory named `.zzz` other than the app dir —
the CLI's daemon home, which holds `.env` and `bootstrap_token`, or another
daemon's app dir — are off limits whatever root covers them. `ScopedFs`
refuses every operation on a path in one — reads, writes, creates, appends,
deletes, through the file actions, the media actions, and the byte routes
alike — with `forbidden` / `protected_dir_not_allowed` (403 on the byte
routes; the message names the directory), whether or not the path exists.
Every filer skips them, and `project_open` refuses one (same error),
whether it's the opened directory or the project's root, so
`zzz ~/.zzz/.env` (which opens `~/.zzz/`) can't index and broadcast those
secrets. The app dir and the paths inside it stay openable, readable, and
writable (the boot refuses an app dir inside a credential directory).
`.env` files elsewhere are ordinary files.

## Reading files

`diskfile_read` reads one file as text:
`{contents, hash, unloaded_reason, size, ctime, mtime}`, `hash` the BLAKE3
of the bytes read (bare lowercase hex). Any regular file in scope can be
read, whether the filer indexes it or not — but one in a protected
directory. It reads the disk as it is now — nothing is cached, and the
filer's index holds no contents — so it returns what's there even before
the filer has seen the latest write. A file over 4 MiB or not valid UTF-8
comes back with `contents: null`, `hash: null`, an `unloaded_reason`
(`too_large`, `not_utf8`), and its `size`. The timestamps come from the
handle the contents were read from, taken before the read, so a write
racing the read leaves them older than the contents, never newer; `size`
is the contents' length when they're loaded. Errors carry the file
actions' reasons (`path_not_found`, `path_not_allowed`,
`symlink_not_allowed`, `is_a_directory`, `not_a_regular_file`, …). Larger
files and bytes go over the byte routes (§ File bytes).

## Saving files

`diskfile_update` writes a file's text. A save based on a read is a
compare-and-swap: it sends the hash of the disk content it's based on as
`expected_hash`, and the daemon writes only if the file, read again just
before, still holds those bytes (§ Conflicts).

Saves are atomic: the content is staged in a hidden `.zzz-tmp-<uuid>` file
beside the target (never indexed or broadcast by the filer), fsynced, and
renamed over the target, so a failed or concurrent save never leaves an
empty or mixed file. What that costs, and where it doesn't hold:

- **Mode and owner** — the file's mode is kept, except setuid and setgid,
  which zzz always drops on a save, and its owner best-effort (a file
  owned by another user becomes the daemon user's when zzz can't restore
  it).
- **A new inode** — a saved file **loses its hardlinks** (other names keep
  the old content) and any xattrs/ACLs.
- **Writable files only** — an existing file must be writable by the
  daemon: a read-only file is refused (`permission_denied`) even though
  its directory would allow the rename.
- **The in-place fallback is not atomic** — when the rename can't happen
  but the file itself is writable — its directory isn't writable, or the
  rename fails `EBUSY` (a bind-mounted file), `EXDEV`, or `EPERM` (a
  sticky directory) — the save writes in place (truncate + write + fsync),
  and a failure midway leaves the file truncated or partial. A new file in
  a non-writable directory fails with `directory_not_writable`.
- **Regular files only** — a directory, FIFO, socket, or device node
  target is refused.
- **Orphaned staging files** — a crash mid-save can orphan a staging file;
  the filer's walk deletes exact `.zzz-tmp-<uuid>` regular files older
  than an hour (ones inside ignored directories stay).

The daemon's mechanics are ./backend.md § Design Decisions → Atomic
writes.

## Creating files and folders

"New file" uses `diskfile_create`, which creates the final name exclusively
(`O_EXCL`) and fails with `conflict` / `already_exists` instead of
overwriting; "new folder" (`directory_create`) fails the same way when the
name is taken, directory or not. For both, a symlink at the name is refused
as `forbidden` / `symlink_not_allowed`, and a missing parent folder that
can't be created under a read-only ancestor reports `permission_denied`
rather than `directory_not_writable`.

- **Where** — the explorer's header buttons create in the active project
  (`Project.new_files_dir`: the directory this client's last open of it
  focused, while still focused, else its root) and are disabled while no
  project is open; the file tree's folder menu creates in that folder
  (§ Creating in the tree).
- **Where the index doesn't look** — a new file or folder in a registry
  project where the index doesn't look — an unfocused repo, a directory no
  entry names — is refused before anything is written
  (`Diskfiles.is_unfocused_path`: it would never show).
- **The name** is trimmed, leading slashes dropped; refused
  (`parse_new_diskfile_name`): a blank name, one naming the directory
  itself, a whitespace-only path segment, a `..` climbing out of the
  directory, and a file name whose last segment is empty, `.`, or `..`.
- **Failures are never silent** — in the list the name is asked for with a
  prompt, and a failure (say a non-writable directory) is reported in an
  alert, as is a failed delete (each alert leads with the name or path);
  in the tree it's typed inline, and a failure shows there.
- **What opens** — a file appearing on disk — seeded by a snapshot or
  created by another tool — never moves the selection or opens a tab; only
  a file created from zzz (`Diskfiles.create_file_at`) is selected and
  opened in a permanent tab — at once if its `filer_change` already arrived, else
  when it arrives (under the path as the backend normalizes it), unless
  the user selects another file or tab or closes its project first.

## Renaming files

`diskfile_rename {path, name}` renames a file within its own directory —
`name` is one plain path component, never the file's own; directories
aren't renamed. It never replaces anything: the file moves by
`renameat2(RENAME_NOREPLACE)`, and a taken name is `conflict` /
`already_exists` with nothing moved. The file's **companions** move with
it — its transcript sidecars, whose names are their link to it
(./media.md § Transcription): each is hard-linked to its new name first, then the file is
renamed (the commit point), then the old names are removed, so a failure
before the commit undoes the links it made, and a retry takes a link a crashed
rename left. Nothing is ever cut off from its audio, but an old name that
couldn't be removed after the commit stays — a file later created at the
old name would pick that transcript up, until sidecars are checked by their
`source.blake3`. A `.md` copy of a transcript is the person's own file and
isn't moved. The name can't hold a `\` (no sidecar could name it). The
reply lists each move, the file first (`renamed: [{path, new_path}]`).

A filesystem that can't do it safely refuses the rename (`conflict` /
`rename_unsupported`) rather than risk it: one without hard links (FAT,
exFAT) when the file has sidecars, one that refuses a sidecar's link
(`fs.protected_hardlinks`, an immutable file), or one without
`RENAME_NOREPLACE` (some FUSE and NFS). A rename is refused
(`conflict` / `job_on_file`) while a job works on the file or on its new
path — a transcription writes its sidecar under the name it was given. The
check, the companions' listing, and the renames run under the job table's
lock, so no job starts on the file between them. The filer reports a
rename as a delete and an add.

### In the app

The `file_rename` intent (`Diskfiles.rename`) renames a file within its
folder through `diskfile_rename` (above) and moves everything
here that follows the file, for the file and each sidecar the daemon moved
with it: the same cell, editing state, and draft (its id kept), the tab with
its place, preview state, selection, and reopen entry, the tree's active
row, the markdown view mode, the compare, and every chat turn's and
prompt's file part. The filer reports the rename as a delete and an add,
which can arrive before the reply: a delete of the file, or of a sidecar
named for it, changes nothing until the reply moves it, so nothing
reads it as deleted, and is applied if the rename fails, unless the file
was reported on disk again since. A save started meanwhile waits for the
rename to settle, then writes at wherever the file is. Refused here,
before the daemon, for a name that isn't one plain path component, a
file that's saving, being recorded, already being renamed, dormant, or
deleted on disk, an audio file with a sidecar saving or already being
renamed, and a new name — the file's or a sidecar's — with a draft or a
tab here, or of a file kept here as deleted on disk. A new name the index
skips (git-ignored, or an ignored name such as `dist`) keeps the file as
uncovered. The tree renames inline (§ Renaming in the tree); the
file's menu elsewhere ("rename file" on the list, tabs, and file views)
and the palette ("rename the file", for the selected tab) ask by a
prompt. Both
parse the name alike (`parse_diskfile_rename_name`: surrounding whitespace
dropped, no `/` or `\`, and not `.` or `..`).

## File bytes

The file actions carry contents as UTF-8 strings inside one JSON-RPC message
(`diskfile_update`, `diskfile_create`), and `diskfile_read` returns text
only for UTF-8 files under its size limit. Bytes have their own path: plain
HTTP routes at `/api/files/bytes?path=<absolute path>` (Rust:
`crates/zzz_server/src/file_bytes.rs`; `src/lib/file_bytes.ts` builds the
URLs).

- **Read** — `GET` returns the file's bytes and honors one `Range: bytes=`
  range (206, or 416 past the end), which is what a media element needs to
  seek. The URL works directly as an `<audio>` or `<img>` `src`: the request
  carries the session cookie.
- **Create** — `POST` creates the file exclusively from the request body, like `diskfile_create`.
- **Append** — `PATCH` with `&offset=` appends the body only if the file is
  exactly `offset` bytes long, and otherwise answers 409 `offset_mismatch`
  with the file's current `size`, having written nothing. A writer that
  streams a file as chunks sends each at the offset it expects: a retried
  chunk can't land twice, and the reply's size tells it whether the first
  attempt landed.

Paths go through `ScopedFs`, and errors carry the same reasons as the file
actions' (`path_not_allowed`, `protected_dir_not_allowed`, `already_exists`,
…) in a flat `{error}` body. The routes need a session or a full-scope API
token; their gates, in order, are ./backend.md § Design Decisions → File
byte routes.

A file in a project is untrusted content, so a read never hands the browser
something to run: only allowlisted raster image, audio, and video extensions
are served with their media type, and everything else — HTML, SVG, XML,
scripts, text — is an `application/octet-stream` download. Every response
that serves or describes a file — a read, a write's reply, a file error —
carries `X-Content-Type-Options: nosniff`, a sandboxing
`Content-Security-Policy`, and `Cross-Origin-Resource-Policy: same-origin`,
and is never cached (`no-store`); a refusal at a gate (a bad query, no
credential, an oversized body, a foreign origin) is a plain JSON error
without them.

These routes are outside the action system — they don't appear in the
actions log or in ./reference.md.

## The file pipeline

The frontend file pipeline is these Cells plus three plain classes — the
per-file editing state, the drafts store, and the metadata index:

- `Diskfiles` — the pipeline's root: the cells of files in use, by path
  (`cells`, a `SvelteMap`; a `Diskfile` exists only while something holds
  its path), beside every indexed file's metadata record (`Diskfiles.index`,
  a `DiskfileIndex`, described below); its `handle_change` is the
  `filer_change` dispatch point. The selected file is the selected tab's,
  none when that tab is a chat's or a view's (`Diskfiles.selected_path`
  derives from it)
- `Diskfile` — one file: `{path, source_dir, content}`; the Cell `id` is
  client-side identity, `path` is the disk identity used for backend
  correlation
- `Drafts` (`Diskfiles.drafts`, plain classes, not Cells) — each file's
  draft, keyed by path: its text, the innermost root it was made under
  (`root`, recorded, not part of the key, since a path can sit under
  several open roots), and `base_hash`, the BLAKE3 of the disk content it's
  based on. It's kept apart from the
  `Diskfile`, which mirrors the disk, and from the editing state, so it can
  outlive both (a draft still keeps its cell). Its `status` is
  derived, never set: `bound`, `stale` (the
  disk's hash isn't `base_hash`, or the editing state saw the disk move),
  `deleted` (the file is deleted on disk), or `dormant` (under no open
  root — its project closed; § Files that leave the index). In-memory
  only, lost on reload
- `DiskfileHistory` — one file's disk, saved, and discarded states (not
  the draft), newest first; capped at 100 entries and 16M characters of
  content (the draft not counted), trimming the oldest but never the
  newest saved state or the entry an editor shows — in-memory only, lost
  on reload
- `DiskfileEditorState` (plain class, not a Cell) — one file's editing
  state, like a VS Code text model: the selected history entry or the draft
  (`current_content`), the conflict flag, and `save_changes()`. It reads and
  writes the file's draft in `Drafts`, and lists it with the history
  (`content_history`); a state made for a file that already has a draft
  shows it, unless the file's first loaded content equals the draft, which
  drops it.
  `Diskfiles.get_editor_state` creates it on first use, detached from the
  calling component (./architecture.md § Cells outlive components), and
  keeps it until the path's last holder lets go
  while it has nothing to keep (`can_drop`: no draft or other unsaved
  content, no discarded edit, no save under way, no heading to reveal) —
  closing a clean file's last tab drops it with the cell, and its saved and
  disk history goes with it — or the diskfile is removed. How a tab shows
  the file — its markdown mode, compare, caret, and scroll — is the tab's
  (`EditorTab`), not the state's.
  A file tab's editor, file-part editors, and other tabs are views over
  it, so a tab switch or remount shows the same draft, selection, and save
  state; a file part sends its draft (§ What gets saved and sent)

Save round trip:

```
User edits → DiskfileEditorState.current_content setter
  → the file's draft (Diskfiles.drafts, based on the disk content's hash)
Save → save_changes() → app.api.diskfile_update({path, content, expected_hash})
  → ScopedFs::write_file (stages the content, compares the file's bytes to
    expected_hash, then renames; the response is the written bytes' hash —
    no content echo)
→ notify watcher fires → Filer updates its index immediately
  → debounced (80ms) filer_change broadcast to all sockets
    → Diskfiles.handle_change → upsert (metadata in place; a held file re-read)
      → diskfile_read lands → DiskfileEditorState.check_disk_changes
        → disk-change history entry
```

The confirmation is the broadcast, not the RPC response — a save and an
external edit look identical to the frontend. The response still gates the
editor: `save_changes()` runs one save per file at a time, and records the
saved entry, clears the modified flag, and takes the response's `hash` as
the next save's base only when the write succeeds — a failure keeps the
edit unsaved and sets `save_error` (a `disk_changed` refusal reads the file
again instead; § Conflicts). If anything moves while
the write is in flight — more typing, another history entry picked, or an
external edit landing after the save's own broadcast — the saved content is
recorded in history but the editor keeps its content and selection, and an
external edit stays the last-seen disk state. The `file_save` intent
(Ctrl+S, ./workbench.md § The keymap) saves the tab's file whichever
editing view shows it — the markdown preview alone, a compare — and a
blocked save hands the focus to that tab's conflict notice (by its key,
`to_conflict_focus_key`).

The index's metadata lives in `DiskfileIndex` (`Diskfiles.index`): one
record per file on disk the index reports (its disknode, keyed by path) —
not the files kept flagged deleted on disk or uncovered. It owns what
derives from the records: the folder tree (`tree_index`), how many files
each directory holds and which hold any (`directory_paths`), and so the
markdown link checks (`Diskfiles.link_index`). Reactivity is two counters
and per-path watches: `membership` moves when a file is added or removed,
`meta` when a record changes in place, each at most once per write or
batch, so a whole snapshot moves each once; `get` and `has` subscribe a
reactive reader to that one path, and a write to a path no reader holds
notifies nothing. A `$derived` read outside any effect leaves its path's
watch behind for good, so read `get` and `has` per path only in component
effects or deriveds that live in one, and anything bulk or imperative from
the counters.

## Contents on demand

A diskfile's content loads when something needs
it, over `diskfile_read` — the only way content arrives: the backend's
disknodes carry metadata alone. `Diskfile.content_status` says where
the content stands: `unrequested`, `loading`, `loaded`, or `unloadable` — a
read found no text (`unloaded_reason`: over 4 MiB, or not UTF-8) or failed
(`content_error`). `Diskfiles.ensure_content` is single-flight per file:
callers share the read in flight, and a change on disk while it's in flight
reads again, resolving with the newer content. Reads queue at most
`DISKFILE_READ_CONCURRENCY` at once (JSON-RPC batches aren't supported),
the selected tab's file first, then the other tabs'. A read never touches
`size` or `mtime`, which stay the index's. What loads content:

- **The editors** — text, markdown, transcript, and file-part editors —
  on view. Until it lands an editor is read-only with a "loading" notice,
  distinct from a file that can't load, and nothing saves
  (`Diskfiles.update` refuses too). The first content to land seeds the
  editing state's original entry: it's how the file was first seen, not a
  disk change, and never a conflict.
- **A `DiskfilePart`** as it attaches (it holds its file —
  `Diskfiles.acquire`), so its content, length, and token counts follow;
  until then a formatted prompt shows a `[loading the content]`
  placeholder for it.
- **The audio view and the recordings page** load the files named like the
  audio's transcript sidecars (`to_transcript_candidate_paths`), holding
  them while shown, whose contents say which are transcripts.
- **Sending and copying** await what's missing: `Thread.send_message`
  creates the turns and sets `pending` at once, then awaits the history's
  file parts still loading before building the request (a cancel meanwhile
  sends nothing). A part whose read failed (`content_error`) is read once
  more, the send being an explicit ask; if that fails too, it stops the
  send: nothing is sent and the assistant turn shows the error, naming each
  such file and saying to remove the parts or disable their turns to send
  without them. A part whose file can't load as text is sent as a marker
  naming the file and why (`[/home/me/big.log: content not loaded — the file
  is over 4 MiB]`, the path relative only inside the app directory, as the
  XML `path` attribute has it), which is what `Turn.content` holds for it,
  so a turn's copy says it too. The copy entries for a file, part, prompt,
  turn, and thread copy loaded content at once, with no await before the
  clipboard write; content still to load is loaded on click, and a read that
  failed is retried once, as a send does (`load_parts_content`,
  `Diskfiles.load_content`); if that wait cost the click's user activation
  the entry stays open saying "loaded — copy again". A file's and a file
  part's entry never shows for an empty file — known by its `size` before
  its content loads.

**Unloadable files.** A file whose read found no text or failed is
`unloadable`. The editor shows it read-only and empty with a "content not
loaded" notice, saying why when the read did (no stale earlier text, no
copy entry), and never saves it (`DiskfileEditorState` ignores edits and
refuses `save_changes`; `Diskfiles.update` refuses to write over it too,
with `conflict` / `content_not_loaded`), since a save would overwrite a
file nobody has seen — as for a file whose content is still loading. A
file part for it contributes a `[content not loaded — …]` placeholder
saying why to a formatted prompt (inside its XML tag, or naming the file
without one) and the marker above to a chat turn's text and request,
instead of silently dropping out. A failed read settles a file unloadable
until its next change on disk or an explicit ask — a copy entry's click or
a send needing it — and a failed re-read keeps the content it had.

**Holding.** A file is held eagerly while it has an editing state or a holder
(`Diskfiles.acquire`, released by `release`): an open tab, a
`DiskfilePart` referencing it, a view reading it (the audio view's and
recordings page's transcript sidecars), its context menu while open
(`DiskfileHold`), or a copy in flight. A hold is by path, so it holds
the next cell at the path too. It doesn't keep a file the index no
longer has (deleted on disk, or uncovered): only a draft or a tab does,
so a part referencing a deleted file finds it missing — though a kept
file whose draft is saved can outlast both (§ Files that leave the
index). A path whose last holder lets go is released in a
microtask (`release_if_unneeded`) unless held again first, so an effect
re-running doesn't release it. Only then does a file have a `Diskfile`
cell: every other file is its index record (`DiskfileIndex`,
`get_by_path(path)`), and `acquire` makes the cell from the record. When
a path's last holder lets go, the cell of a file on disk is dropped with
its editing state, unless that has something to keep
(`DiskfileEditorState.can_drop`) — its record stays, and the next hold
makes a fresh cell, its content read again on demand.
`peek(path)` reads the cell without holding or making one. Every
disknode that arrives for a file already held — an `add` or `change`, a
`project_open` index, a reconnect's snapshot entries — re-reads an
eagerly held file, keeping its content until the new one lands so its
editor never turns read-only meanwhile, and drops any other file's
content back to `unrequested`, to load again on next access. A re-read
of unchanged text changes nothing (`check_disk_changes` compares
strings), so a resync raises no spurious conflict.

## Disk changes and drafts

`Diskfiles` records every content change in the file's editing state, if it
has one — whether or not an editor is mounted — so a file reopens on the
disk content, never text a save would write back over an external change. A
clean editor follows the disk.

Editing keeps one draft per file, updated in place and dated to the latest
edit; editing from another entry picked in the history starts a new draft
and sets the previous one aside as a _discarded_ entry (under the draft's
id, so its history row stays). A draft is based on the disk content it
started from (`base_hash`), and rebased when our own save lands under it
(typing continued past the save).

A draft goes away only when its text stops being unsaved work, or the user
lets it go:

- **Saved** — once the write succeeds, if the draft still holds exactly
  the saved text (typing during the save keeps it).
- **The disk lands on it** — a disk change whose content equals the draft
  (our own save's broadcast arriving before its response, another program
  writing the same text) becomes the disk-change entry under the draft's
  id; a draft that outlived an earlier editing state is dropped the same
  way when the file's first loaded content equals it.
- **Edited back** to exactly the disk content.
- **Set aside** as a discarded entry — by editing from another history
  entry, or by `discard_draft`: the close dialog's "don't save", the
  conflict notice's "keep the disk version", and "discard them" on a file
  deleted on disk.
- **"Clear unsaved edits"** in the history view.

Discarded entries are ordinary history, so the history caps and "clear
history" can drop them. Saving records a saved-state entry of its own even
when a discarded entry holds the same text, and "clear history" always
keeps an entry for the disk content (recording one if none holds it), so it
never leaves the editor on an older state that a save would write back.

A file with a draft or showing something other than the disk is marked ● in
its tab and in the explorer (the accessible name says "unsaved changes", or
"changed on disk").

## Conflicts

A disk change under the user's content (the draft, or a picked older entry)
keeps that content and sets `disk_conflict`; a draft whose `base_hash` isn't
the disk's is stale too, even one made before this editing state (it
outlived an earlier one). zzz shows the conflict as soon as it lands, since
agents and tools write files while you edit, and keeps both versions in its
history — VS Code keeps a dirty buffer on an external change too, but
reports the conflict only when saving ("the content of the file is newer",
with Compare / Overwrite).

**The notice.** While the editor shows content that differs from the disk
(`has_conflict`), saving is paused: Ctrl+S (which moves focus to the
notice) and the save button write nothing, and a notice offers:

- **overwrite with your draft** (`save_draft({overwrite: true})`) or
  **keep the disk version** (`discard_draft`, the draft set aside in the
  history); either returns focus to the pane shown (the diff, while a
  compare stays), and both versions are in the history to compare.
- **show disk version** (while it shows, it reads **show your draft**, or
  **show your version** for a picked entry) — the file on disk in place of
  the draft, in the editor, the markdown preview, and file-part editors
  alike, read-only (`showing_disk`, `shown_content`): a look, not a
  choice. It never changes the draft, the history, what's marked ●, what a
  save writes, or what a file part sends — only the views read
  `shown_content`; a newer disk change shows as it lands, and in the
  markdown view a click on the preview only moves the read-only editor's
  caret. It ends with the conflict — however that resolves — when an entry
  is picked from the history, or when the file is deleted on disk (so its
  return shows the draft), and isn't offered while the file is gone.
- a **compare** toggle — the diff from the disk version to yours in place
  of the editor (§ Compare); settling it in the notice ends it when it
  leaves nothing to show.

A disk change equal to the draft settles the conflict, the content of our
own save in flight landing on disk (our broadcast, with typing continuing
past it) resolves rather than raises one, and a new draft typed on the new
disk content starts clean.

**A save waits for what the frontend was told of.** A change on disk
arrives as metadata and its content by a read, so a save first waits for
any read of the file in flight or queued (`Diskfiles.pending_read`) — the
re-read a `filer_change` or a reconnect's snapshot starts — then decides on
the content it brought; the save buttons are busy meanwhile
(`save_pending`), and a conflict the wait uncovers takes the focus (unless
the user moved on meanwhile). If the file's last read failed, the save
reads it once more, and refuses ("couldn't check the file on disk") if
that fails too — so short of an explicit overwrite, a change the frontend
was told of is never written over unchecked.

**The daemon checks for what it wasn't.** A save sends the hash of the disk
content it's based on — the last disk content the editor recorded
(`last_seen_disk_hash`, the same content `has_conflict` weighs the edit
against; the draft's `base_hash` when the state has recorded none) — as
`expected_hash`. `zzzd` stages the content, then reads the file again and
writes only if its bytes still hash to it; otherwise nothing is written and
the save fails `conflict` / `disk_changed` — a file changed, grown past the
4 MiB a read returns as text, or gone. The editor then reads the file again
(`save_pending` meanwhile), so the change lands like any other: a conflict
under the draft, its notice saying why the save stopped, or — when the disk
now holds what was being saved — a save that's done. A failed re-read says
so in `save_error`, the draft kept. The response to a save carries the hash
of the bytes it wrote, which becomes the base at once, so a save queued
behind it is based on what it wrote, not on the re-read its broadcast
starts.

**An overwrite** (**overwrite with your draft**) is checked the same way,
against the disk version the conflict showed — the one the user chose to
write over, its `last_seen_disk_hash` taken at the click, so a newer
version whose read lands while the save waits, for that read or for a
rename, doesn't move it. When that version has no hash yet (a file a save
just recreated, not read back), the overwrite is refused if the text read
since differs, unless the file is deleted again by then. A newer write is refused and read, and shows as a
new conflict rather than being replaced: the notice stays and takes the
focus back (unless the user moved it elsewhere while the save waited), and
`save_error` says the file changed on disk again, until the disk settles on
the draft. An overwrite queued behind a save in flight takes its base when
it runs, after that save. A save of a file deleted on disk compares too,
expecting it absent: it's an exclusive create, refused if anything is at
the path, so a file something else recreated before the filer reported it
is read and shown, not replaced.

**What goes unchecked.** When the last read of a file still on disk had
failed (`content_error`) at the click, there's no version the user can
trust as shown, so the overwrite sends no hash and writes over whatever is
there: the way to force a save. So does a save of content that came without a
read (seeded from JSON — no app path does). And for every checked save
there's the gap between the daemon's compare and its rename (or, on the
in-place fallback, its truncate): a write landing in it is replaced
unseen. No lock spans another process's write, so the compare narrows the
window to that gap rather than closing it.

## What gets saved and sent

Saving writes what the editor shows (`current_content`) — the draft, or an
older entry picked to restore it. A file part (`DiskfilePart.content`)
sends the draft if there is one, else the disk content — never merely an
entry an editor is viewing — and its XML tag says so with `unsaved="true"`
(plus `changed_on_disk="true"` or `deleted_on_disk="true"`, replacing user
attributes with those keys only while they're added); the part view labels
it "unsaved draft" too. VS Code's AI features likewise read the dirty
buffer; zzz marks it, since a model otherwise can't tell a draft from the
file.

The close dialog's "save" and the conflict notice's "overwrite with your
draft" save the draft (`save_draft`), showing it first, even when the
editor showed an older entry; with no draft, "overwrite with this version"
saves what's shown.

Line endings aren't kept: a textarea reads a CRLF file's line breaks as
`\n`, so its first edit saves it with `\n` throughout, with no indicator.

## Closing a file's tab

Like VS Code: closing the last tab of a file with a draft (the close
button, Ctrl+Q, or the contextmenu) asks **save**, **don't save**, or
**cancel** (the `tab_close` intent answers `asking`;
`EditorArea.request_close_tab`, `DiskfileCloseDialog`). "Don't save"
discards the draft into the history (`discard_draft`), and a file kept
only for it — deleted on disk, uncovered, or from an unfocused repo — is
forgotten with it. The question lapses if the draft goes away meanwhile
(saved or discarded elsewhere), and a cancel during the save keeps the
tab. The question is its group's (`EditorGroup.pending_close_request`):
the dialog asks the shown group's, so switching project hides it until the
switch back. A reopen shows the draft if there is one, else the disk
content.

Unlike VS Code a draft doesn't depend on its tab — it's app-level — so
programmatic closes (`close_tab`, `close_all_tabs`, a preview tab reused
for another file) close without asking and keep the draft, reachable from
the explorer's ● and file parts.

## Files that leave the index

`Diskfiles` upserts by path — for seeds and for both `add` and `change` —
so a path never has two `Diskfile`s. A file that leaves the index is
forgotten, its editing state and history dropped — unless it has a draft
(edited in a tab, a file part, anywhere) or a tab, which keep it. A kept
file is forgotten once it has neither, when its draft is discarded (from the
editor's notice or a "don't save") or its last tab closes
(`Diskfiles.release_if_unneeded`). Saving its draft with no tab open
doesn't forget it at once. How it's kept depends on why it
left:

- **Deleted on disk** (a `delete`) — kept flagged `deleted_on_disk`
  (marked in its tab, the explorer, and the editors), so saving writes the
  path back (always allowed while flagged; a successful save clears the
  flag right away) and the `add` broadcast reattaches it (same id). That
  save is an exclusive create (`diskfile_create`, `O_EXCL`, recreating
  missing parent directories), never a blind overwrite: a delete reported
  for a file still on disk (a re-prune) or one recreated unwatched (its
  project closed meanwhile) makes it fail (`already_exists`), and the file
  is flagged `uncovered` and read again, so the disk version shows as any
  refused save's does — a conflict under a draft. A rename made outside
  zzz arrives as a delete plus an add, so an open tab stays on the old
  path, marked deleted, and the new path isn't opened (zzz's own rename
  moves the tab, § Renaming files).
- **Unfocused** — its repo was unfocused: it isn't deleted, and is kept as
  it is, unflagged (./projects.md § Projects); a refused save whose
  re-read finds it gone flags it deleted.
- **Uncovered** — it left the index otherwise (its project closed, its
  repo dropped from the registry): it isn't deleted either, and may still
  be on disk. It's kept flagged `uncovered` ("not indexed by an open
  project" in its tab, the explorer, and the editors, apart from
  "deleted"). Saving it isn't forced as a deleted file's is, and sends the
  hash of its last read as any save does, so an edit made on disk
  meanwhile is refused (`disk_changed`, then a conflict); a refused save
  whose re-read finds the file gone flags it deleted, so saving again
  recreates it.

A kept file under no open root at all (`Diskfiles.is_dormant` — its project
closed) is _dormant_: the daemon would refuse it (`path_not_allowed`), so
it isn't sent. Its tab says "(project closed)", the editors offer **reopen
project** (`Projects.open` on the file's directory, as `zzz <file>` would —
the file may be gone — reconciling the files known there), and the close
dialog offers **keep draft** in place of save. Nothing is lost, and closing
the project doesn't ask first: reopening it reattaches the file (same id),
and its draft is checked against the disk then by its `base_hash` — stale
if the disk moved while it was closed, deleted if the file is gone (under
the directories the reopen focuses; a registry root's loose file is found
gone only when it's next read or saved).

The explorer's list shows a kept file for its draft or tab
(`Diskfiles.explorer_listed` — the window's project's, and those under no
open root, a closed project's among them); pickers don't, except one kept
from an unfocused repo (`on_disk`); a `DiskfilePart` shows and sends the draft, marked deleted only when it's
deleted on disk. History and editing state are page memory; tabs and layout
resume from the saved workspace (./workbench.md § Saved workspaces).

### A tab with no file

A file tab with no file here — back onto a deleted file, a pasted link to
one outside the open projects — asks the daemon why
(`Diskfiles.check_absent`, a `diskfile_read` kept as `Diskfiles.absent`,
forgotten when the tab closes or the file gets a cell, asked again when a
snapshot lands or directories leave the index): missing (`path_not_found`), outside
every root (`path_not_allowed`), or in a protected directory
(`protected_dir_not_allowed`) strikes its label through, and its body says
which (`to_diskfile_absence_text`); a file read but not in the index, or
another refusal, reads unstruck. Outside the open projects, the body offers
to open the file's project (`path_open`, which opens the file too when
that project's index holds it; when it doesn't, the tab asks again and
says so).

## File views

A file's tab picks its view in one place, `DiskfileView`, by the file's
content kind (`to_diskfile_content_kind` — the extension, since the file
index carries no type):

- audio — the player (`DiskfileAudioView`, ./media.md § Playing audio)
- a raster image — `DiskfileImageView`: the image from the byte route, fit
  to the view or at its own size (the extensions the route serves as
  images, never SVG)
- a transcript sidecar — `DiskfileTranscriptView` (./media.md
  § Transcription)
- markdown (`.md`, `.markdown`) — `DiskfileMarkdownView` (§ The markdown
  view)
- everything else — the text editor (`DiskfileEditorView`)

`DiskfileView` keys the view on the tab and the file, so a switch mounts a
fresh one and nothing a view holds for its file — the outline's lights, a
playback position — carries over to the next.

### Per-tab view state

Each tab keeps its view state (`EditorTab`, VS Code's per-editor view
state): the markdown mode and the compare (below), and the text editor's
caret, selection, and scroll — the markdown view's source pane's, and its
preview's scroll. A file's view unmounts when its group selects another tab,
so it writes the positions to its tab as it hides and restores them as it
shows, once the content is in it (`editor_tab_view_position.svelte.ts`, attachments
the views pass to `ContentEditor`, `SourceEditor`, and `MarkdownPreview`
through their `attrs`) — a markdown mode switch, which unmounts a pane,
keeps them too. A pane hidden under a compare restores once the compare
ends, and a link to a heading drops them for the heading.

The state is in the tab's JSON, so a closed project's parked workspace
keeps it (its shown tab's positions taken first,
`Workspace.capture_views`), and a reopened closed tab comes back with it;
a preview tab reused for another file starts afresh
(`EditorTab.reset_view`), a renamed file's tab keeps its own.

### The details drawer

Every file view keeps its details — the file's actions, info, and history —
in one drawer at its right edge (`DiskfileDetailsDrawer`). The drawer is
open by default and its state is the workspace's
(`Workspace.show_diskfile_details`), so it holds across files and views; with it closed, an error from an action
in it (a failed save, say) shows beside the view instead
(`DiskfileSaveErrorNotice`). One icon toggle at the end of the group's
tab strip (`DiskfileTabActions`) writes it, and the drawer
follows. Toggling resizes the panes beside it once, at the start — its
wrapper takes the drawer's width in the flow, or gives it up, at once — and
only its content animates, sliding in from beyond the view's edge or back
out over the widened panes, at the drawer's width so nothing re-wraps,
clipped to the drawer's box. Opening mounts the content off the edge first
and styles it there before the drawer opens, so its move transitions; a
first render or a remount starts in place, unanimated. Closing, the content
is inert, and gone once its slide ends (at once with reduced motion). Each
view's root is a stacking context (`isolation:isolate`), so the drawer's
`z-index` over the panes, and the markdown source editor's own, stay inside
the view.

### Compare

Either view can show a **compare** in place of the editor
(`DiskfileCompareView`, fuz_code's `CodeDiff`): the diff from a base — the
disk version, or any entry of the file's history, picked in the view — to
the content being edited, unified or split (`Workspace.diff_split`, the
`diff_split_toggle` intent, shared by every diff). It's opened by the
`file_compare_set` intent — from the actions in the details, the conflict
notice, or the palette — and its base is kept by the tab
(`EditorTab.compare_base`): a newly opened tab of the file shows the
editor, a split or a reopened closed tab its compare again, and settling
a conflict in its notice ends it when it leaves the compare nothing to
show (a compare from a history entry with other text stays). An editor
the view's mode shows stays mounted beneath it, hidden, so its undo survives.
However a compare stops — the diff's close, a compare toggle, the palette,
a settled conflict — the view's shown pane takes the focus back, as a mode
switch's does, when the focus was in the view or nowhere
(`return_focus_on_compare_stop`); a focus elsewhere stays. The diff is
computed in the browser; above `DISKFILE_COMPARE_FOLD_MAX_LENGTH` a diff leaves its
unchanged regions out rather than folding them, which would still render
every line, and isn't highlighted. A base with CRLF or CR line endings is
compared as LF, as the editor reads it, with a note saying whether saving
converts the file's endings or only that version's differ.

### The markdown view

The markdown view is the text editor's twin over the same editing state:
its source in `SourceEditor` (fuz_code's highlighted `CodeTextarea`) beside
a live `MarkdownPreview`, or either alone — split, preview, or source, a
mode chosen per tab (the `markdown_mode_set` intent) and kept by the tab
(`EditorTab.markdown_mode`, so a newly opened tab of the file starts at
the default, while a split copies its tab's view state), defaulting to the
split, or to the preview when the content can't be loaded. Ctrl+Shift+1,
2, and 3 switch to split, preview, and source from anywhere on the page —
the textarea included, since Ctrl+Shift types nothing — for the view in
the active group alone, and not from an input or contenteditable outside
the view, from a terminal view or for a key one took, or while a modal
dialog is open.

The view parses the source once with `mdz_parse` and hands the nodes to the
preview, the outline, and the link list. Its details add the document's
outline and its broken links: clicking either scrolls the preview to it and
puts the editor's caret at its source, in whichever panes are shown.

**The outline** lights where the reader is, as a docs page's links do
(`markdown_outline.ts`). A heading's section runs to the next heading at
its level or above, or to the document's end, so sections nest. Every
section overlapping the source range the pane being read shows — the
preview, or the editor alone — is dimly lit, a parent with any child; the
section the reader is at is brighter, with `aria-current="location"`.
Wherever the editor shows, it's the innermost section holding the caret,
however the panes are scrolled; placing a caret ends any heading followed
before it. With no caret — the preview alone, or before the editor has
one — it's the topmost heading whose top is in the pane: going down,
the next takes over as soon as the current one starts to leave the top;
going up, the previous only once its heading is back in view; with no
heading in view, the current holds while its section shows. The view
re-reads the pane on scroll sync's frame (`onframe`) after a scroll, a
resize, a re-render, a mode switch, or the drawer opening, measuring by
binary search a few of the preview's cached leaf blocks or the editor's
characters, each on its line on the backdrop, and nothing while the drawer
is closed or closing, whose lights clear as it closes.

**The source map.** The preview renders with mdz's source offsets
(`source_offsets`: each
element carries its node's `data-mdz-start` / `data-mdz-end`), which map it
back to the source (`markdown_source_map.ts`). The editor holds and mdz
parses the source as a textarea reads it — a CRLF file's line breaks as
`\n` (`to_textarea_value`) — so the caret, the offsets, and the outline's
positions index one string; the draft is untouched until an edit. In the
split, three things track the editor:

- **The caret's block** — the innermost block whose range holds the caret
  (its end included, so typing at a line's end stays in its block) gets
  the `markdown-caret-block` class, a sliver in the gutter. The preview
  queries its blocks once per render, so a caret move reads no DOM.
- **Click-to-source** — a plain click in the preview puts the caret at the
  source start of the innermost element under it, inline marks included,
  and focuses the editor, which scrolls to match the preview, so nothing
  moves under the pointer. A link, a control, a multi-click, a modified
  click, or the end of a selection drag acts as it would anywhere, and a
  touch tap jumps nowhere, since focusing the editor would open the
  on-screen keyboard. In the preview alone a click does nothing more: that
  mode is for reading, and a click there switching layouts would be a jump
  the reader didn't ask for.
- **Scroll sync, in lockstep** (`MarkdownScrollSync`) — the pane the user
  last touched (wheel, pointer, touch, key, or focus) leads, or the preview
  after a click-to-source, and the other follows its scroll on the next
  frame, aligned on the tops and bottoms of the innermost blocks (a table's
  rows, not their cells) and interpolated between them, so it moves
  smoothly through a long block; over the leader's last screenful the
  follower eases to its own bottom. A follower's scroll never syncs back,
  so there's no feedback loop, and a re-render or a resize realigns the
  follower. The editor measures its lines on `CodeTextarea`'s highlight
  backdrop. Lockstep rather than the preview following only the caret's
  block, so reading the source by scrolling it reads the preview too; the
  mapping is one pure function (`to_synced_scroll_top`), so another policy
  is another caller.

**Links.** `MarkdownPreview`'s links never navigate the app
(`markdown_links.ts` resolves them; the preview only acts):

- **Where a link goes** — an external link opens in a new tab; a
  `#fragment` scrolls the preview; and with the file's `path`, a relative
  link resolves against the file's directory, a root-relative `/docs/x.md`
  against the innermost of the index's roots holding the file (usually the
  repository's, the way a repository host reads it), with any query
  dropped and the fragment kept. A link to an indexed file opens it in the preview tab — a middle-
  or Ctrl/Cmd-click in a kept tab instead — and a fragment on a markdown
  file reveals that heading once its content shows
  (`markdown_pending_fragment` on the target's `DiskfileEditorState`). A
  link to a folder opens the folder's README if the index has one.
- **Broken** — a link the file index says is missing, inside a root it
  covers and outside what it skips (`to_innermost_unindexed_part`, each
  holding root's rule — ./projects.md § Projects). The index lists only
  files, so what it never indexes reads as missing too: an empty folder, a
  symlink, a file in an unreadable subdirectory, or a path that isn't
  UTF-8.
- **Unknown**, never broken, since the index can't see there — a link
  outside every root (a relative `..` climbing out of the root included),
  in a registry project's unfocused repo the index doesn't cover (a registry itself
  adds only its root's top level and its focused repos; a link to an entry's
  dir counts with or without its trailing slash, while an unregistered
  directory linked without one can read as a missing loose file), in what the
  index skips (titled "not indexed" with why: an ignored name, or under a
  focused git root what git ignores or a repo of its own — so a link into
  a tracked `dist/` there can be broken), or root-relative and not found.
- **Inert** — everything else: protocol-relative, other schemes,
  same-origin absolute URLs, a root-relative `..` past its root, or any
  `..` past `/`, and any relative link in a preview without a `path`.

Each mark has a title saying why, and follows the index and the content as
they change. The preview pairs each link with its rendered anchor by their
source offsets, not the `href`, since mdz can rewrite a root-relative
`href` (SvelteKit's `resolve`) — an anchor matching no link node, like one
an injected component renders, gets no mark, and a click on one that isn't
external goes nowhere — and follows a click from the link's reference.

## The explorer

The explorer (`DiskfileExplorer`, the sidebar's files view) shows the same
files as a folder tree (`DiskfileTree`, the default) or as a flat, sortable
list (`DiskfileList`), switched by the folder toggle in its header (the
`explorer_mode_set` intent, `Workspace.explorer_mode`). Both show the
explorer's roots (`Diskfiles.explorer_roots`: the app directory, the scoped
directories, and the window's project); the list adds the
files kept under no open root (below). The sort controls
belong to the list, and "collapse all" to the tree — "expand all" while
nothing is expanded, which reopens what the last collapse closed
(`DiskfileTreeState.collapse_all` keeps it in the workspace), else opens
every root.

### The list and the picker

The explorer and the file picker stay responsive with tens of thousands of
files: their `SortableList`s are `windowed`, rendering only the rows in or near
the scroll viewport (every row the same, measured height) with padding standing
in for the rest, and re-sorting from the previous order (`sort_with_hint`), so
a file added or removed doesn't pay for a full sort. Both list the index's
records, not cells (`Diskfiles.on_disk`, and the explorer's
`explorer_listed`, `listed` — which adds a record made from each file kept
for a draft or a tab — the window's project's, and those under no open
root), and their rows take a path (`DiskfileListitem`), so a row looks its
cell up only for its status and its menu's content entries. Both order by
path or by the metadata on disk — `mtime` and `ctime`, and in the picker
the size in bytes — so a file of unknown size or time goes last in both
directions, and equal values tie by path (every `sort_by_text` and
`sort_by_numeric` breaks ties by `id`). The picker also filters by path
(case-insensitive substring). Rows scrolled out of range unmount, so focus
on one is lost when it scrolls away.

### The tree

The tree has one top row per root — the app directory, each scoped
directory, the active project's root — labeled with the root's path
(`~`-relative under the home), and under it folders before files, each
sorted by name (case-insensitive, numbers by value), with names relative to
their folder. It's one flat, windowed list of its visible rows, and
deriving them walks only the expanded folders, so a large index costs what
is open, not what is indexed. The expanded folders and the active row are
the workspace's, per project (`Workspace.tree_expanded`,
`tree_collapsed_roots`, `tree_active_key`, read through
`DiskfileTreeState` on `DiskfileExplorerState.tree`), so they survive a
switch to the list and back.

- **Compact rows** — a chain of folders that each hold only the next shows
  as one row, `a/b/c`, expanded or collapsed as one, and expanded only
  while every folder in it is, so a row that joins a folder below it (`x`
  and `a/b` become `x/a/b` when `x`'s other files go) never opens one the
  user didn't.
- **Folders come from the files** (`DiskfileIndex`, kept in step as files
  come and go), so an empty folder doesn't show — except one created from
  the tree, which it keeps until a reload (`DiskfileTreeState.created_dirs`;
  one deleted meanwhile by another program lingers until then too).
- **Nested roots** — a root nested in another shows under it as a folder
  holding the same files, once it holds any, and those files stay in the
  outer root after the nested one closes (a registry's root keeps only what
  its top level and focused repos cover) — unless the outer root's walk
  never enters it (the app directory, whatever its name; what the root's
  rule skips — `to_unindexed_part`: a `.git` or other always-ignored name,
  a `.zzz-tmp-` staging name, and `node_modules` and the other fixed names,
  or under a focused git root what git ignores or a repo of its own
  (`nested`)), where it shows only as its own root. Under a focused git
  root a tracked `dist/` shows.
- **Kept files** — a file deleted on disk or uncovered but kept for its
  draft or tab stays in its folder, marked like in the list.
- **Repos** — a registry's repos that aren't focused show as lazy rows
  that expanding focuses (./projects.md § Projects).
- **Keyboard** — Up and Down move, Right expands a folder or moves into
  it, Left collapses it or moves to the parent, Home and End jump, Enter
  opens a file in a permanent tab, Space previews it, and either toggles a
  folder; F2 renames the active file inline (§ Renaming in the tree); the
  ContextMenu key (or Shift+F10) opens the active row's menu. Focus stays
  on the tree, which names the active row by `aria-activedescendant`, so
  it survives the row scrolling away.
- **Pointer** — a click previews a file, a double click opens it, and a
  click toggles a folder.

### Context menus

A file's menu (`DiskfileContextmenu`, on list and tree rows, tabs, and the
file views) copies the file's absolute path, its
path relative to the innermost indexed root holding it (the same from any row
showing it, `to_diskfile_copy_paths`), and its name; opens a terminal in its
folder, unless the file is deleted on disk (`terminal_open` with that `cwd`,
shown in the panel and named by its folder, since it runs no command); and, on
list rows and tabs, reveals it in the tree (the `file_reveal` intent, which
shows the explorer in the sidebar, over `DiskfileExplorerState.reveal_in_tree`:
switches the explorer to the tree, expands its folders, makes its row active, and scrolls to it). A folder
or root row's menu (`DiskfileDirectoryContextmenu`)
creates a new file or folder inside it, opens a terminal there, expands every
folder below it or collapses them, and copies its path, relative path, and name
— a root only its path. Expanding skips the folders the rows never show, and
past `EXPAND_ALL_BELOW_CONFIRM_FILE_COUNT` files below (counted from the index's
links, not walked) asks first: every file then shows, and each file added
or removed rederives them all — an unfocused repo isn't focused by it. A
compact row acts on its innermost folder. A registry's focused repo's menu
also unfocuses it; an unfocused repo's lazy row has a "repo" menu instead —
focus it, open a terminal there, copy its path, relative path, and name.
Rename, move, and deleting a folder wait on backend actions.

### Creating in the tree

A create in the tree names the new file or folder inline, VS Code style: an
input (`DiskfileTreeNameInput`) shows as the folder's first child, expanded
first; in tree mode the header's create buttons open it at the row of the
directory they create in (`Diskfiles.new_files_dir` — a focused repo's, or
the project's root), falling back to the prompt when that row doesn't
show. Enter creates and Escape cancels, both returning focus
to the tree unless the user has moved it elsewhere meanwhile; the tree
leaves every key typed in the input to it, and its own arrows pass over the
input's row. Leaving the input creates a valid name and drops a blank or
refused one (a name the backend already refused isn't sent again), but not
when the whole window lost focus or the row scrolled out of the window — the
name being typed lives on the state (`DiskfileTreeState.naming`), and the
input refocuses when it remounts with focus lost — if focus went elsewhere
meanwhile, it's dropped instead. An input is dropped too when its folder
stops showing (collapsed, emptied, its root closed) or the tree goes (a
switch to the list). A name's problem shows under the row as it's typed,
announced politely, except a file name's trailing `/`, a step on the way to
`sub/x.md`; a refused commit's shows the same place as an alert, or in the
tree's note when no input shows it (gone meanwhile, scrolled out, or left
for another row) — after a switch to the list, once the tree is back. The
box sits over the rows below — they keep one height for windowing — and lets
clicks through. A `/` in the name creates the folders on the way. A new file
opens in a permanent tab and is revealed in the tree, now or when its
`filer_change` arrives. It does neither if the tab selection has moved since
the create began, and isn't revealed if another input is open for typing by
then. A new folder is revealed and expanded, unless another input is open by
then. What the file index skips (`Diskfiles.to_unindexed`, by every holding
root's rule: any part with an ignored name, such as a folder `node_modules` on
the way under fixed names, or a `.zzz-tmp-` name; under a focused git root a
path git ignores or a repo of its own) is created but never shows, so, unless
another input is open by then, a note says why — the name it skips, the path
git ignores, or the repo — kept in view at the top of the tree until it's
dismissed, the next key in the tree, or the next create, rename, or repo focus
or unfocus — not a click on a file or folder, which would shift the rows under
a double click — and a file there isn't waited for. Any file this client
creates (`Diskfiles.create_file_at`) is revealed the same way, an audio or
transcript view's "edit a copy" included.

### Renaming in the tree

F2 on the active file, or a file row's "rename file", renames it inline
through the same input as a create (`DiskfileTreeNameInput`, the state's
`naming` — one create or rename at a time, either replacing the other). The
input takes the file's row in place, its name filled in and the part before
the extension selected (a dotfile's whole name). Enter, Escape, leaving the
input, a scroll out and back, the row ceasing to show, and the problem notes
behave as for a create; the name is parsed as one plain name in the file's
folder (`parse_diskfile_rename_name`), and an empty name or the file's own
(untouched, or once trimmed) ends it sending nothing. It commits through the
`file_rename` intent (§ Renaming files), read-only while in flight; the
daemon's refusal shows as an alert, the input kept — and, when no input
shows it (its folder collapsed, it failed scrolled out or after the user
moved to another row, the tree switched to the list), in the tree's note
too, as for a create. Unless another input is open by then, the renamed
file is revealed at its new name, the keyboard on it, or, when the index
skips the new name and nothing keeps it in the tree, a note says why.

## Known limitations

- **Files over 4 MiB or not UTF-8 are read-only** — never loaded, edited,
  or saved as text (§ Contents on demand → Unloadable files); their bytes
  go over the byte routes
- **No persistent undo** — a save overwrites the file on disk. The per-file
  history (`DiskfileHistory`) lasts while the file is held or its editing
  state has something to keep (§ The file pipeline), and it and every
  unsaved draft are page memory: lost on reload — leaving the page while
  any file has unsaved changes asks first (`beforeunload`) — and with a
  session that ends (logout, or a recheck finding it revoked), which drops
  the App and its drafts
- **Overwritten silently still** — a write landing between the daemon's
  compare and its rename, and whatever an overwrite after a failed read
  replaces (§ Conflicts). A file rewritten faster than a read round trip
  can't be overwritten from zzz: each overwrite is refused, read again,
  and refused again
- **A save makes a new inode and normalizes line endings** — hardlinks,
  xattrs, and ACLs are lost (§ Saving files), and a CRLF file's first edit
  saves it with `\n` throughout (§ What gets saved and sent)
- **Compares are diffed and rendered whole, in the browser** — a large
  file's compare leaves out unchanged regions and highlighting, but a
  rewrite of most of its lines (a reformat, a re-indent) still renders tens
  of MB of HTML for a file near the 4 MiB read cap, and again on each edit
  while it shows; there's no cap on the changed lines yet
- **Symlinks are invisible** — the filer never follows or indexes a symlink
  (file or directory), and `ScopedFs` rejects symlinked paths, so linked
  files don't appear in the file tree
- **Folders can't be renamed, moved, or deleted**, and a file is renamed
  only within its folder — the rest waits on backend actions
- **Markdown** — mdz gives a paragraph interrupted by a block inside a
  blockquote an `end` that runs into the next line's `> ` prefix, so a
  caret on that prefix marks the paragraph above
