# zzz

> nice web things for the tired

`@fuzdev/zzz` — software garage for power users and devs: projects, files,
terminals, chat, prompts, and audio recording in one local-first app, with
Claude, ChatGPT, and Gemini via BYOK. SvelteKit frontend (static SPA), Rust
(Axum) backend, Svelte 5 runes, fuz_schema schemas.

zzz has a single **Rust** backend: `crates/zzz_server` (Axum), whose
`zzzd` binary also serves the frontend — a prerendered static SPA, no JS
runtime in production. The about route is public; every other route
sits behind the auth gate (./docs/architecture.md § Auth gate).

Conventions and standing rules: the [fuz-stack skill](https://docs.fuz.dev/skills/fuz-stack).

## Development Stage

Early development, and not yet on npm; breaking changes are expected and welcome.
PostgreSQL holds auth and each account's saved workspaces (`zzz_workspace`,
zzz's own migration namespace); the rest of the domain state (files,
terminals, projects, jobs) is in memory, lost on a daemon restart. Auth,
HTTP, realtime (WS + SSE), dispatch, and DB come from the spine crates
(`fuz_db`, `fuz_auth`, `fuz_http`, `fuz_realtime`, `fuz_actions`). Planned
work is in [GitHub issues](https://github.com/fuzdev/zzz/issues).

## Checks

```bash
gro check          # typecheck, test, gen, format; CI adds --lint --build --workspace (a clean git tree)
cargo xtask dev    # the terminal module if needed, then zzzd + Vite — the user runs it
```

`gro check` doesn't cover:

- **The Rust gates** — clippy, `cargo test --workspace`, the PostgreSQL leg,
  the doc-link gate, `cargo fmt --check`, and `cargo xtask check-release`
  (./crates/CLAUDE.md § Gates and censuses). CI runs them in its `rust` job.
- **The cross-process suites** — `npm run test:cross`, which holds the TS
  specs to the running Rust backend (./crates/CLAUDE.md § Integration Tests).
  CI runs them nightly, not on a push.
- **The terminal module's tests**, skipped with a notice when the module isn't
  built (§ fuz_terminal).

The Rust crates need the sibling Rust workspaces `fuz` and `fuz_repos`
checked out alongside this repo (path deps), and `pglet`, which
`fuz_testing` path-depends on; terminals need Zig 0.17 (without it the app
runs and each terminal says the module is missing).

## Docs

Before changing a subsystem, read its doc:

- ./docs/architecture.md — actions and intents, cells, the content model,
  data flow (completions, session load, resync), the auth gate, security
  posture, and the index of known limitations
- ./docs/workbench.md — the frame, the URL and locations, workspaces, the
  keymap, editor groups and tabs, the command palette
- ./docs/files.md — the app directory, `ScopedFs`, reading and saving, the
  editing pipeline (drafts, conflicts), file views, the explorer
- ./docs/projects.md — projects (registry, checkout, directory), focus,
  root scope, and the filer
- ./docs/terminals.md — terminals: the cells, the panel and tabs, output
  pacing, the adapter
- ./docs/fuz_terminal.md — the terminal emulator binding and its renderer
- ./docs/media.md — recording, playing audio, jobs, transcription
- ./docs/providers.md — AI provider integration, adding new providers
- ./docs/development.md — setup, commands, production build, the `zzz`
  CLI, environment variables, patterns, testing; to add a cell, an action,
  an intent, or a view, follow its § Extension Points
- ./docs/backend.md — the Rust backend's internals: each crate, boot and
  configuration, the auth pipeline, app state and dispatch, the
  cross-process suites, known issues, design decisions
- ./docs/reference.md — generated action-spec + cell-class tables (`gro gen`)
- ./crates/CLAUDE.md — the Rust backend (`zzzd`), the CLI crate, xtask,
  the test binary, integration tests

## Architecture

The two core abstractions are **Cells** (reactive state) and **Actions**
(RPC). Cells hold the domain state as Svelte 5 rune classes with
fuz_schema schemas. Actions are symmetric JSON-RPC 2.0, frontend and backend
equal peers. Content model: `Chat → Thread[] → Turn[] → Part[]` (TextPart or
DiskfilePart); prompts also hold Parts. Cell classes are registered in
`src/lib/cell_classes.ts` (purposes in ./docs/architecture.md § Cell
Registry); action specs in `src/lib/action_specs.ts` (the generated table in
./docs/reference.md — zzz's own specs only; the spine methods the backend
registers are described in ./crates/CLAUDE.md).

### Actions

- A request action has two halves: the TS spec in `src/lib/action_specs.ts`,
  and the Rust spec and handler in `crates/zzz_server/src/`. A cross-process
  suite holds them together, so `gro check` passes with one half missing.
- **Never edit generated outputs** (`action_collections.ts`,
  `action_metatypes.ts`, `frontend_action_types.ts`,
  `docs/reference.md`) — edit the `*.gen.ts` generators and run
  `gro gen`.
- **Run `gro gen` after changing action specs or `cell_classes.ts`** — handler
  types and `docs/reference.md` are generated from them. `action_specs.ts`
  and everything it imports stay plain `.ts`, never a `.svelte.ts` module, so
  the generators load without the Svelte compiler.
- Action specs use strict `object()` — never `strip_object()` / `loose_object()`,
  except the streaming `_meta` (`ProgressMeta`), a completion's messages
  (`CompletionMessage`), and its progress `chunk`.
- A **UI intent** (open, close, move, toggle — never keystrokes) is a
  `local_call` spec, `satisfies IntentActionSpec` with a `label`, a
  `version`, and a `history`, listed in `all_intent_specs`, and called as
  `app.intents.my_intent(input)`, never through `app.api`.

### Cells

- Cell schemas use `cell_json_schema({...}, 'ClassName')` (`cell_types.ts`:
  `CellJson`'s entries then the cell's, with `cell_class_name` metadata
  declared on fuz_schema's `SchemaMeta`); the `cell_class_name` equals the
  class's key in `cell_classes.ts` (never `constructor.name`, which
  minification mangles).
- Every field has a default or is `optional`, except fields a cell can't
  exist without (such as `Diskfile.path`, `EditorTab.address`, `Job.job_id`,
  and `Turn.role`).
- Schema and class types agree: a non-null class field never defaults to `null`.
- No `$effect` in Cell classes — effects belong in components.
- The constructor calls `this.init()` last; register every class in `cell_classes.ts`.
- Cells that outlive a component are never constructed in its init,
  `onMount`, or an `$effect` directly — wrap the construction in
  `create_detached` (`reactive_helpers.svelte.ts`), or their `$derived`s
  freeze when the component unmounts.

### Components

- Icons beside text use fuz_ui's `Icon`, decorative unless given `label`, so
  an icon that's a button's only content needs the button's `title`; a bare
  `Svg` scales to its container, so use it only with an explicit `size` or in
  an `icon_button`, whose square it fills.
- A `Contextmenu` wrapper is `display: contents` — put layout classes on an
  inner element, not on the wrapper (it has no `attrs` prop).

### fuz_terminal

`src/lib/fuz_terminal/` binds libghostty-vt (Ghostty's emulator, wasm) in
three layers: the DOM-free binding (`ghostty_*.ts`), the renderer
(`FuzTerminal.svelte`, app-free), and zzz's adapter (`TerminalView.svelte` +
`terminal_view_link.ts`). What a change must not break — detailed in
./docs/fuz_terminal.md, and for acks, paste, and the adapter in
./docs/terminals.md:

- **The manifest, never constants** — enum values, offsets, and option types
  come from `ghostty_manifest.ts`; every `GhosttyResult` is checked.
- **Memory** — retake linear-memory views after any export call that can
  allocate; free scratch on every path.
- **Effects** run synchronously inside `write` and `resize`; `write`,
  `resize`, `dispose`, `set_effect`, and `encode_paste` on the same terminal
  inside one throw `GhosttyReentrancyError`.
- **Poisoning** — an escaped exception poisons the instance; recover with a
  fresh one. Each view instantiates its own.
- **One render state per terminal**.
- **No clipboard effects** until there's a way to ask the person first.
- **Replays answer nothing** (`{replay: true}`, reply effects unregistered).
- **Acks follow parsing** — a chunk is acked only once the emulator parsed it.
- **Keys** — `should_fuz_terminal_pass_key` decides what the browser keeps;
  Ctrl+C is always the program's.
- **Paste** — only from zzz's context menu, whole or not at all, with
  confirmation for text that could run commands.
- **Global shortcuts** must not act on a key pressed in a terminal view
  (`is_fuz_terminal_key_target`), except a `KEYMAP` binding marked `always`
  (./docs/workbench.md § The keymap).
- **Classes and layout** — no fuz_css utility class in `FuzTerminal`'s
  output (`FuzTerminal.classes.test.ts`).

The module isn't committed: `cargo xtask ghostty-vt` builds it (Zig 0.17)
into the gitignored `static/fuz_terminal/ghostty-vt.wasm`, and `cargo xtask
dev` builds it when missing or stale. **`gro build` doesn't notice it
appearing** — run `gro build --force_build` after building the module.

### fuz_app

zzz is the reference implementation for Cell and Action patterns. The SAES
runtime lives in `@fuzdev/fuz_app` — zzz imports ActionSpec, ActionEvent,
ActionDispatcher, transports, and `create_rpc_client` from
`@fuzdev/fuz_app/actions/*.ts`; Cells and IndexedCollection stay in zzz.
`Uuid` / `create_uuid` come from `@fuzdev/fuz_app/primitive_schemas.ts`;
`Datetime`, `DatetimeNow`, and `get_datetime_now` are zzz's own (`datetime.ts`).

## Files, scope, and the app directory

The rules code most often trips on; the full ones are ./docs/projects.md
(projects, root scope, the filer), ./docs/files.md (the app directory,
`ScopedFs`, saving, editing), and ./docs/media.md (recording).

- **All filesystem access goes through `ScopedFs`** — path validation, no
  symlinks, absolute paths only. Roots: the app directory,
  `PUBLIC_ZZZ_SCOPED_DIRS`, and each open project's root.
- **Projects**: `project_open` (and so `zzz <path>`) opens a trusted
  `repos.toml` registry, else the git checkout, else the directory.
  Opening a path **focuses** its repo. A focused directory is indexed
  whole, a registry's root at its top level, anything else not at all —
  but **file access is the whole root**: a path in `~/dev`'s registry puts
  all of `~/dev` in scope.
- **Roots are strictly inside `$HOME`** unless `ZZZ_ROOTS_OUTSIDE_HOME`
  names them (the app directory needs no naming), and never `/`, `$HOME` or
  an ancestor, or under `/proc`, `/sys`, `/dev` (`root_policy.rs`).
- **Protected directories are off limits under every root**: credential
  directories (`.ssh`, `.gnupg`, `.aws`, `.kube`, `.docker`,
  `.password-store`) and `.zzz` directories other than the app dir —
  refused lexically, before touching the filesystem
  (`protected_dir_not_allowed`). `.env` files are ordinary files.
- **The index is metadata only**; the client reads a file's content on
  demand (`diskfile_read`).
- **Saves are atomic** and a save based on a read sends its BLAKE3 `hash`
  as `expected_hash` (`disk_changed` if the file moved on); new files and
  folders are created exclusively.
- **The app directory** (`PUBLIC_ZZZ_DIR`, default `.zzz`) holds `cache/`,
  `recordings/`, `run/`, and a reserved `state/`; the CLI's daemon home
  `~/.zzz/` holds `.env` and `bootstrap_token`.
- **Local tools** (`ffmpeg`, whisper.cpp) are found once at boot and never
  given the audio file's path (`ffmpeg` reads and writes only handles
  `zzzd` opened); transcription is a daemon-side **job**.

## Environment Variables

`zzzd` reads only its process environment. The `zzz` CLI supplies it from
`~/.zzz/.env` (the process env wins); `cargo xtask dev` from
`.env.development` (the file wins). The frontend's `PUBLIC_ZZZ_SERVER_*` and
`PUBLIC_ZZZ_WEBSOCKET_URL` are baked in by `gro build` (`src/env.ts`). PTY
terminals don't get `SECRET_*`, `FUZ_*`, `ZZZ_*`, `PUBLIC_ZZZ_*`,
`DATABASE_URL`, or `PORT`. A new variable `zzzd` reads also goes in the CLI's
lists in `crates/zzz/src/daemon_launch.rs` (`PATH_VARS` if it holds a path,
`REQUIRED_ENV` if the user must set it, else `ZZZD_ENV`). A test there
fails on a missing `ZZZ_*`, `PUBLIC_ZZZ_*` or `SECRET_*` name; a `FUZ_*` one
is kept by hand. Every variable and its rules:
./docs/development.md § Environment Variables.

## The CLI

`zzz` (crate `crates/zzz`) starts or finds the daemon (`~/.zzz/` home,
port 4460) and opens the UI — the browser, or a configured opener. It
never searches the current directory for `zzzd` or an opener, so an
untrusted checkout can't get its own binary run with your secrets. The
installed app (`cargo xtask install`, then `zzz`) uses its own database,
`zzz`; dev's is `zzz_dev`. Full rules (discovery, env, port, exit codes,
`daemon.json`, the opener): ./docs/development.md § The `zzz` CLI.

## Security posture

zzz is a single-operator local app on loopback. **Every session and every
full-scope API token has the daemon user's powers** — terminals, opening a
project anywhere the root rules admit, reads and writes in scope outside
the protected directories. The root and protected-directory rules are a
guard against mistakes, not a sandbox: a terminal is a shell as the same
user. Accounts keep other OS users' processes and other browser origins
out, not same-user processes, and don't separate accounts from each other.
Only zzz's own UI can drive the daemon from a browser — every request
passes the **Origin** allowlist (which names only origins that are zzz's
own), a **Host** check, and a refusal of **CORS-simple POSTs**. Full
posture: ./docs/architecture.md § Security posture.

## Known Limitations

The main ones; ./docs/architecture.md § Known Limitations indexes them
all, and each doc's own § Known limitations has the detail:

- **Domain state is in memory** — lost on a daemon restart; the frontend
  resyncs and reopens its projects. Each project's **workspace** (layout,
  tabs, tree) is saved for the account and resumed on load, the last save
  winning across windows; **chats, prompts, terminal presets, and file
  drafts** live in page memory, lost on reload.
- **Focus is by hand**, and **every indexed file ships** in the focus
  reply, so focusing a big repo costs a big reply (replies aren't capped).
- **Files over 4 MiB or not UTF-8** are read-only; no persistent undo;
  symlinks are invisible.
- **WebSocket auth** at upgrade only, with event-driven revocation; no
  batch JSON-RPC.
- **The terminal emulator** lacks scrollback scrolling, IME, and mouse
  reporting.
- **Transcription** is batch and needs `ffmpeg`, whisper.cpp, and a model.
- **No git integration** beyond read-only repo status; **no MCP/A2A** yet.
