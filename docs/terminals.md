# Terminals

PTY terminals drawn by zzz's own terminal view: the `Terminal` cells, the
panel and terminal tabs, the wire between a view and its process, output
pacing, and the adapter that hosts the emulator (`TerminalView.svelte`, a
`FuzTerminal` over Ghostty's emulator). Elsewhere:

- ./fuz_terminal.md — the emulator binding and its renderer: effects, the
  frame data, keys, paste, drawing, the host API, and what the emulator
  doesn't do yet
- ./backend.md § Design Decisions → PTY terminals — the daemon's side:
  `PtyManager` (`crates/zzz_server/src/pty_manager.rs`, over the native
  `fuz_pty` crate), its window and queue constants, spawn, and reaping
- ./development.md § Terminal emulator module — building the wasm module

## Actions and the data path

`terminal_create` (→ `{terminal_id}`), `terminal_data_send` (stdin),
`terminal_resize`, `terminal_ack` (output consumed), and `terminal_close`
(→ `{exit_code}`) are `request_response`; `terminal_data` (output chunks)
and `terminal_exited` are **account-scoped** `remote_notification`s — sent
to every socket of the account that created the terminal, not to all
sockets like `filer_change` nor to one socket like `completion_progress`.

```
User types in a focused FuzTerminal (TerminalView.svelte), or pastes from its context menu
  → the key encoder's bytes, a paste's encoded text, or the emulator's reply to a live query
    → ondata → TerminalViewLink.send (streaming UTF-8 decode)
      → terminal.send_input(data)  (Terminal cell's ordered queue)
    → app.api.terminal_data_send({terminal_id, data})  (one in flight per terminal)
      → handlers::terminal → PtyManager::write (enqueue on the terminal's input queue)
        → the terminal's task writes each chunk in full as the PTY accepts it
  → child process output → the terminal's task (readiness-driven read,
    incremental UTF-8 decode)
    → terminal_data sent to the owning account's sockets
      → frontend_action_handlers.terminal_data.receive
        → frontend.terminals.receive_output(terminal_id, data, sent_bytes)
          → the Terminal cell buffers the chunk and forwards it to any
            attached TerminalView's link, which writes it into the emulator
            (parsed synchronously; drawn at the next animation frame)
            → as soon as the write returns: app.api.terminal_ack({terminal_id, bytes})
              (batched) → PtyManager::ack, which paces the terminal's reads
```

## Cells, the panel, and tabs

Terminal state lives in app-level Cells, not components: `app.terminals`
(`Terminals`, every terminal in the order they were added; those whose
view is the panel's, `in_panel`; the panel's list, `listed`, and the shown one,
`active`, the workspace's pick) and `app.terminal_presets`
(`TerminalPresets`, seeded once with the default presets).

- **The panel** (`TerminalPanel`, in the frame's panel row) shows one
  terminal beside the list (`Terminals.listed`), under a toolbar: a
  new terminal, the presets (run, add, delete), a restart of the shown
  one, and the panel's hide. Each terminal's view in the panel
  (`TerminalBodyView`) stays mounted while it's hidden — and while the
  panel is, which `Dashboard` lays over the main area's bottom at its
  size, invisible and inert — so its emulator keeps parsing at the size it
  shows at, and showing it replays nothing; another project's views stay
  mounted too.
- **One view** — a terminal has one view: the panel's, or an editor tab's
  (§ Terminal tabs) — never both, and moving it between them is the
  gesture (`terminal_move`, from either one's context menu or the palette;
  `tab_open` moves it too, as a split or a drag between groups does). An
  editor tab's terminal leaves the panel (`EditorArea.terminal_ids`, any
  open workspace's groups; a closed project's parked tab doesn't count, so
  its terminal comes back to the panel until the project reopens, nor does
  the no-project window's while a project shows — `Workspaces.holding`).
  Closing a terminal's tab sends it back to the panel, its process running
  on; removing the terminal closes its tab.
- **By project** — a project's panel lists the terminals whose spawn `cwd`
  its root holds (`is_terminal_listed`), adopted ones too — a nested open
  project's among them, so a shell in a registry's repo shows in the
  registry and in the repo's own project — and those no open root holds
  (no `cwd`, or one outside every open root, or its project closed).
  Showing a terminal the window's project doesn't list — a preset pinned
  to another project's folder, say — switches to the innermost project
  holding it first (`to_terminal_project_root`). Switching project stops
  nothing.
- **Focus** is the DOM's, so a cell asks for it
  (`Terminals.focus_requests`) and the panel focuses the view.

The intents:

- `terminal_open` starts a shell, by default in the active project's
  focused repo, else its root (`to_project_terminal_cwd`).
- `terminal_preset_run` runs a preset as its one terminal in the project
  it starts in (the innermost open root holding its folder, switched to
  first) — shown if it's running, restarted if it ended, else started.
- `terminal_select` (a listed terminal only), `terminal_restart`,
  `terminal_remove`, and `terminal_move` act on a terminal by its cell's
  id; showing a terminal an editor tab holds selects that tab, switching
  to its project first.
- `terminal_toggle` (Ctrl+backtick) shows the panel with its terminal
  focused (a new one if there's none), or from the focused panel hides it,
  the focus going back to where it came from.

### Terminal tabs

A terminal's editor tab (`{kind: 'terminal', id}`, ./workbench.md § Tabs)
is its one view while it has one: always permanent, in at most one group —
a split or a drag moves it rather than showing it twice, a split refuses
to empty its group, a reopened closed tab moves it from wherever it went
since, and a workspace restored (parked or saved) drops a terminal tab
another open workspace shows. It's kept mounted while another tab of its
group is selected (`keep_mounted`), so a tab switch replays nothing; a
project switch or a page outside the workbench unmounts it, and showing it
again replays (§ Known limitations).

The tab's id is the cell's; one naming no terminal here (a removed one's,
a URL's or a resumed snapshot's daemon id that nothing runs) reads struck
through as ended. Its URL is `/terminals/[terminal_id]`, by the daemon's
id (`to_url_tab_address`, the cell's while it has none), which a restart
rewrites in place and a reload finds again (`from_url_tab_address`, which
also knows the ids a terminal restarted here had); back or forward onto
one focuses the group of the shown workspace that has its tab, and
otherwise opens it in the active group, moving it from the panel or
another project's workspace.

## Output

Each `Terminal` keeps a bounded buffer of its output
(`TERMINAL_OUTPUT_MAX_LENGTH`, about the most recent 1M characters, oldest
dropped first, trimmed at a line or chunk boundary) whether or not a view
is mounted. `attach_output` streams new output and hands back the buffered
history, which a (re)mounted view replays into a fresh emulator — after a
dim "earlier output not kept" line if output was dropped — as a replay
write (`{replay: true}`), which answers nothing: a query in the
history (cursor position, device attributes) was for the view attached when
it arrived, if there was one, and an answer now would be typed into the live
process. What the history does to the emulator's state carries forward
(./fuz_terminal.md § Effects). Live chunks after it are plain writes,
whose queries the view answers.

Output for an unknown `terminal_id` is held (capped at 64K characters)
only while a `terminal_create` is in flight, since a new shell's first
output can arrive before the create response.

## Output pacing

Each `terminal_data` carries `sent_bytes`, the backend's running total of
the terminal's output, and the `Terminal` acks the `sent_bytes` it has
consumed through with `terminal_ack`. The backend stops reading a terminal
that gets 1 MiB ahead of its acks, which blocks the process until the view
catches up — the kernel blocks it in its write, as a slow local terminal
would — and reads again once 256 KiB or less is unacked.

- **Consumed** means every attached view's emulator has parsed the chunk,
  or, with no view attached, that the chunk is in the buffer — which drops
  its oldest output, so it never backs up. A ready view parses a chunk
  before `write` returns, and `TerminalViewLink` calls the listener's
  `consumed` right after.
- **A view still loading its module** queues the chunk unparsed, so its
  `consumed` waits until the view leaves `loading` (the view's `onstatus`,
  which calls `TerminalViewLink.view_status_changed`): at `ready` the
  queued writes have been parsed, and every chunk that waited is consumed
  in order; at `failed` or `poisoned` nothing will parse them, and they're
  consumed too, so a view that can't draw never holds the process blocked.
  So the backend's window bounds what can queue while a view loads.
- **A view that detaches** stops being waited on — the cell drops its
  listener, and what that listener hadn't consumed counts no more. A
  `write` that throws is logged and its chunk still consumed: an exception
  never reaches the cell's delivery to its other listeners.
- **Announcing** — the backend paces a terminal only against a connection
  that has acked it, so the `Terminal` announces its position
  (`TerminalOutputAcker.announce`: an ack sent at once, 0 when nothing has
  been consumed) when the process starts, before any view has consumed
  anything — a new terminal is paced from its first byte.
- **After a reconnect** (`Terminal.receive_socket_connect`) it holds the
  acks (`TerminalOutputAcker.hold`) until the first chunk on the new
  connection and announces that chunk's start: a position consumed before
  the connect is behind the output sent while the socket was down, which
  never arrives, so acking it could leave the terminal paused for good on
  output this tab can't consume. Between a reconnect and that announce
  reaching the backend — about a round trip after the first chunk — the
  output is unpaced.
- **Batching** — `TerminalOutputAcker` batches the acks: one at once when
  256 KiB are waiting, otherwise after a short delay so the last of a
  burst is acked too, and never more than one in flight — what's consumed
  meanwhile waits for it and goes in the next. The ack threshold is no
  higher than the backend's resume mark, so a view that has caught up
  with a paused terminal acks at once rather than after the delay.
- **Other tabs' terminals** — output for a terminal this tab doesn't hold
  is never acked, so the backend never slows one down for this tab.
- **Acks are flow control, not user actions**: they stay out of the
  actions log (`QUIET_ACTION_METHODS`), and one answered `not_found` — its
  terminal closed or exited first — just ends the acks.

## Input

`Terminal.send_input` keeps at most one `terminal_data_send` in flight per
terminal and coalesces data typed meanwhile into the next send, so
keystrokes stay ordered even though the backend dispatches one socket's
requests concurrently. A `queue_overflow` (the child isn't reading its
input) requeues the refused data ahead of newer input and retries with
backoff — nothing was enqueued, so a resend can't duplicate — and shows
the error until a send succeeds; other failures are shown without a retry,
since the data may have been delivered. New input that would take the
characters waiting past `TERMINAL_INPUT_PENDING_MAX_LENGTH` is refused.

The view's bytes arrive as `Uint8Array`s (keys typed, replies to live
queries) and are decoded as UTF-8 by a streaming decoder per view, since
input goes over the wire as text. `Terminal.resize` coalesces to the
latest size the same way; the view calls it with its size in cells when
its emulator is created and whenever its box or font changes.

## The view

`TerminalView` is zzz's adapter around one `FuzTerminal`, and
`TerminalViewLink` (`terminal_view_link.ts`) the wiring between the cell
and one view — attach and replay, acks, input decoding, resize — kept out
of the component so tests drive it with a real `Terminal` cell.

- **Layout** — it fills the height its host gives it (the panel's box, or
  its editor tab's) and lays the emulator's box over a stretched flex item
  absolutely, so the box has a definite size
  (./fuz_terminal.md § What a host provides).
- **The module** comes from `load_fuz_terminal_module`
  (`fuz_terminal_module.ts`): `static/fuz_terminal/ghostty-vt.wasm`,
  fetched and compiled once per page and shared by every view, a failed
  load dropped so the next view retries. A missing module — a 404, or an
  HTML page in its place — leaves the view `failed` with a message naming
  `cargo xtask ghostty-vt`, and so does a load that hasn't settled within
  `FUZ_TERMINAL_MODULE_LOAD_TIMEOUT_MS` (about 30 seconds; the fetch is
  aborted), which is what ends a load that would never finish: the view
  fails, the output it held is released, and its retry is offered. The
  process runs regardless and its output buffers, though nothing answers
  its queries, so a shell that waits for a reply at startup stalls until
  its own timeout.
- **Recovering** — a view whose emulator is `poisoned` shows "reopen", and
  a `failed` one "retry": either remounts it — a fresh instance, replayed
  from the cell's buffer — and a retry loads the module again, so building
  it and retrying recovers without a page reload.
- **Keys** — the view takes keys (`accepts_input`) exactly while
  `send_input` takes bytes, so a terminal whose process ended leaves keys —
  Tab included — to the browser. It never takes focus on its own: a click
  or Tab focuses it. It keeps one key for the host, Ctrl+backtick
  (`pass_key`, the workbench's `terminal_toggle`).
- **Global shortcuts** — a view taking keys marks its root
  (`data-fuz-terminal-keys`), and the workbench's keymap (`keymap.ts`)
  leaves keys whose target is inside one (`is_fuz_terminal_key_target`) to
  the terminal, as it leaves a text field's (the chords with Ctrl but the
  tab chords excepted there) — all but Ctrl+backtick. The app's other
  global key handlers run beside the panel's terminals, which every page
  hosts: the markdown view's mode chords leave a key a terminal took
  (`defaultPrevented`) or whose target is one alone, and the keymap's
  Ctrl+S (`file_save`) one whose target is one; a context menu takes keys
  only while it's open; a new global shortcut makes the same check.
- **Copying everything** — the copy button and the context menu's "copy
  output" read the emulator's text (`get_text`: the scrollback and screen,
  soft wraps joined).
- **Scrollback** — the view passes `TERMINAL_SCROLLBACK_MAX_BYTES` (2 MiB)
  as the emulator's `scrollback_max_bytes`: the limit counts the
  emulator's memory, pruned in whole pages, so a wider or more styled
  terminal keeps fewer lines, dropping the oldest; the library's default
  keeps a single page. A remount replays the whole output buffer, so the
  fresh emulator keeps the newest history up to the limit.

### Paste

The emulator's paste rules — the encoding, the safety rule, whole or not
at all — are ./fuz_terminal.md § Paste. The adapter supplies the text, the
room, and the question (`paste_terminal_text`, `terminal_paste.ts`, over
`FuzTerminal.paste`):

- **The clipboard** — the context menu's "paste" (enabled exactly while
  the terminal takes input) reads the clipboard (`read_clipboard_text`,
  `navigator.clipboard.readText`, started in the entry's activation, since
  a browser allows the read only with a user gesture — Chrome asks for
  permission once, Firefox shows its own paste button) and hands the read
  to the view.
- **Room** — a paste longer than the terminal's input takes now
  (`Terminal.input_room`: what's left of
  `TERMINAL_INPUT_PENDING_MAX_LENGTH` after the input waiting to be sent,
  which `send_input` would otherwise drop the whole paste past) is refused
  whole, naming the limit — measured as `send_input` measures, the
  bracketed frame included, and before the text's safety, so a paste that
  can't fit is never asked about.
- **Asking** — unsafe text is pasted only once the person confirms it
  (`confirm`), and the confirmation covers only the hazard asked about: if
  the program toggled bracketed paste while the person was asked and the
  text is unsafe in the new mode, nothing is sent and the notice says to
  paste again, which asks about the text as it is then (text the toggle
  made safe is pasted). Asking again at once instead could repeat for as
  long as a program kept toggling; the refusal is bounded.
- **Outcomes** — a failed or empty read, a refusal, or a view that takes
  no input is shown in the view as a notice until the next paste that
  doesn't fail, or it's dismissed — never thrown. A paste that goes
  through focuses the terminal.

## Status

`starting` → `running` → `exited` (natural exit via the account-scoped
`terminal_exited`, with its code) or `closed` (the user's `terminal_close`,
with the code from its response, or `null` if the process outlived the
close grace or was already gone), or `failed` (spawn error), or `lost` (§ Lost terminals).
Exits are recorded on the cell whether or not a view is mounted.

## Starting, restarting, and adopting

`Terminals.create` always spawns a shell: the user's own for a bare shell,
which types nothing (`terminal_create` with no `command`: the daemon's
`$SHELL`, read at each spawn, when it's an absolute path to an executable
file, else `sh` from `PATH` — `user_shell` in `pty_manager.rs`), and a
POSIX `sh` for a command line (`terminal_create({command: 'sh'})`),
whatever `SHELL` names. A command line is typed into it via the input
queue — queued while starting, so it goes ahead of anything else sent
before the process starts — so the shell stays open once the line has
run. A typed line reaches the shell verbatim (trimmed):
`parse_terminal_command` only splits off its first word as `command` (for
display and a preset's default name) and keeps the rest of the line,
separator included, as the one arg, which `format_terminal_command`
rejoins byte for byte — quoting, comments, and continuation lines are the
shell's to interpret. If the process exits before the create response
arrives, the queued input is discarded.

- **Restart** closes a running terminal (and gives up if the close fails,
  rather than orphan a live process), then spawns a fresh process into the
  same cell with a new `terminal_id` and cleared output.
- **Remove** closes it if running, then disposes the cell.
- **Adoption** — the terminal list is in page memory, and the daemon's
  list is the truth it's rebuilt from: `terminal_create` sends the
  terminal's `display` (its name, command line, and preset — the daemon
  spawns a shell and never reads it; omitted when it has none of these or is
  past its bounds), which the daemon keeps with the `cwd` and lists in
  `session_load`'s `terminals`, in the order they were created. Each
  snapshot adopts the listed terminals no cell here has
  (`Terminals.reconcile`, `Terminal.adopt`) — after a reload, or another
  window's — so no process runs unseen and unacked (the flood an orphaned
  terminal made). The daemon keeps no output, so an adopted terminal's view
  starts with the "earlier output not kept" line, and its acks wait for its
  first chunk on this connection, as after a reconnect. Adoption waits
  out a spawn in flight, whose terminal the snapshot may list before its
  reply names it, and never takes back a terminal a stale snapshot still
  lists that this client let go (removed, restarted, or abandoned
  mid-spawn) or saw end while no terminal here held it. Every window of
  an account adopts all its terminals.

## Lost terminals

A terminal the backend no longer has becomes `lost`, with an
`error_message` saying why, and its queued input is dropped: when
`terminal_data_send` or `terminal_resize` answers `not_found`, or when the
session snapshot loaded after a reconnect doesn't list a terminal that was
running (the message tells a zzzd restart — a new `server_instance_id` —
from a process that ended while the connection was down, whose
`terminal_exited` was missed, or that another tab closed, which sends none). A lost terminal
can be restarted. The backend drops a terminal just before sending its
`terminal_exited`, so one can be marked lost moments before its real exit
arrives; the exit then wins (`exited` with its code).

Output sent while the socket was down is lost too, so a reconnect flags
each running terminal's `output_gap`, and its view shows a dismissible
"connection lost — some output may be missing" notice.

## The process

Each terminal is one backend task that owns the PTY master and the child
process (./backend.md § Design Decisions → PTY terminals has the
mechanics). What a client can rely on:

- **Input order** — chunks are written in the order `terminal_data_send`
  calls reach the handler; sends on one socket are dispatched
  concurrently, so keeping keystrokes ordered across sends is the client's
  job (§ Input).
- **Exit** — on natural process exit the task reaps the child, sends
  `terminal_exited` with the real exit code to the owning account's
  sockets, and removes its entry.
- **Close** — an explicit `terminal_close` signals the process (`SIGTERM`
  by default, or `SIGKILL` — any other signal is `invalid_params`), then
  closes the PTY master — the hangup ends a shell that ignores SIGTERM —
  and returns the exit code in the RPC response, or `null` if the process
  is still running after a short grace; the backend keeps reaping it
  (SIGKILL after 3s), and no `terminal_exited` is sent for a closed
  terminal.
- **Unknown ids** — `terminal_data_send` and `terminal_resize` for an id
  the caller has no live terminal under — unknown, ended, lost to a
  restart, or another account's — fail with the same `not_found`, and so
  does `terminal_close` (the frontend treats that as closed: the process
  is already gone).
- **`cwd`** — a `terminal_create` `cwd` must be absolute (`invalid_params`
  otherwise), so it never resolves against the daemon's own working
  directory.
- **Environment** — children get the server's environment minus its
  secrets and config (`SECRET_*`, `FUZ_*`, `ZZZ_*`, `PUBLIC_ZZZ_*`,
  `DATABASE_URL`, `PORT`); everything else (`PATH`, `HOME`,
  `SSH_AUTH_SOCK`, …) passes through, and `TERM` is `xterm-256color`, the
  xterm-compatible terminal Ghostty's emulator is.
- **No persistence** — terminals are pure in-memory process state; a
  server restart ends them, and clients find them `lost` when they resync.

## Known limitations

- **Any account can open a shell** — any authenticated account can create
  a terminal, which runs as the daemon's OS user; account scoping keeps
  one account's terminals from another's, and isn't a security boundary
  (./architecture.md § Security posture)
- **The environment scrub is not isolation** — it keeps the daemon's API
  keys, cookie keys, and DB URL out of the child's environment, but the
  shell runs as the same user and can read `/proc/<zzzd pid>/environ` or
  the `.env` files; the prefix match also drops the user's own `FUZ_*`
  variables from terminals
- **Output runs at the browser's pace** — a flood (`cat` of a huge file,
  `yes`) runs at the speed the browser parses it — drawing is separate, at
  most once per animation frame, and skips the frames in between — and a
  tab in the background, where the browser throttles timers, may slow such
  a process further. Input, resize, and close still work while it's
  blocked
- **A stalled tab blocks what it alone shows** — nothing times a stalled
  client out: a tab that stays connected and stops acking (its JavaScript
  frozen) keeps the terminals it alone shows blocked until it resumes or
  its socket closes
- **Unpaced output** — a client that never acks (a raw API client, not
  zzz's UI) gets the output unpaced, and falling more than the outbound
  budget behind closes its socket, the terminal running on
  (./backend.md § Known Issues → Outbound queue); so is the round trip
  after a reconnect (§ Output pacing)
- **A terminal another window just started** — output for a terminal this
  tab doesn't hold, one another window started since this tab's last
  `session_load`, is dropped unacked, so a flood from one whose window
  closed closes this tab's socket once it falls the outbound budget
  behind; the reconnect's snapshot adopts it, and this tab paces it from
  then on
- **Every window holds every terminal** — each adopts all of its account's
  terminals, so a terminal another window closes stays `running` here (a
  close sends no `terminal_exited`) until this window sends to it (`lost`)
  or reconnects, and two windows showing one terminal both answer its
  queries and set its size
- **Earlier output isn't kept** — a page reload picks the backend's
  terminals back up without their earlier output, and a view mounted later
  (a restart's fresh view, a reopen) is replayed from the cell's bounded
  output buffer, not from an earlier view's scrollback (§ Output)
- **A terminal tab replays when its group shows again** — the panel keeps
  every terminal's view mounted, but a terminal's editor tab is mounted
  only while its workspace shows on a workbench page: a project switch, a
  page outside the workbench, or a move between the panel and a tab
  remounts it, replaying the terminal's bounded output buffer, so a long
  history comes back truncated and a full-screen program's screen may not
  come back whole until it redraws. Moving the emulator into the
  terminal's cell would end it
- **Output lost while disconnected** — notifications sent while the socket
  was down aren't replayed; the view says so (§ Lost terminals)
- **The emulator** — no scrollback scrolling, IME composition, or mouse
  reporting; paste is from zzz's context menu only; keys follow Ghostty's
  encodings (./fuz_terminal.md § Known limitations)
- **Linux only** — `fuz_pty` needs Linux, and the sibling Rust workspace
  checked out beside this repo (./development.md § PTY terminals)
