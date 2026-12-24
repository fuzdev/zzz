# Development

Development workflow, extension points, and common patterns.

## Setup

Requires Node (>=24.14), the Rust toolchain pinned in `rust-toolchain.toml`
(rustup installs it automatically), PostgreSQL, and the sibling
[fuz](https://github.com/fuzdev/fuz) and
[fuz_repos](https://github.com/fuzdev/fuz_repos) Rust workspaces checked out
alongside this repo as `fuz/` and `fuz_repos/` (path deps — including
`fuz_pty`, and `fuz_repos` and `fuz_git` for repo registries), and
[pglet](https://github.com/fuzdev/pglet) as `pglet/`, which `fuz_testing`
path-depends on. Terminals
also need [Zig](https://ziglang.org/download/) 0.17, which builds the
terminal emulator's module (see [Terminal emulator
module](#terminal-emulator-module)); without it everything else runs.

```bash
git clone https://github.com/fuzdev/fuz.git
git clone https://github.com/fuzdev/fuz_repos.git
git clone https://github.com/fuzdev/pglet.git
git clone https://github.com/fuzdev/zzz.git && cd zzz
createdb zzz_dev      # PostgreSQL database the dev backend connects to
cargo xtask dev-setup   # generate .env.development (idempotent)
npm install           # Node dependencies
cargo xtask dev         # build the terminal module if needed and the Rust backend, then run it with the Vite frontend
```

`cargo xtask dev` first checks that `.env.development` and
`node_modules` are there and creates the dev bootstrap token when it's
missing, then runs the `cargo xtask ghostty-vt` step — a no-op when the
module is current and its build tools are there, a build when it's missing
or stale (a couple of minutes the first time). When it can't (no Zig, no network, a failed build)
it warns and carries on: the app runs, and terminals use the module already
installed or, with none, show a message saying how to build it. It then
rebuilds `zzz_server` (`cargo build -p zzz_server`) on every run,
binds the backend on `4461`, and serves the Vite frontend on `5460` (proxying
`/api` and `/health` → `4461`; the WebSocket connects to `4461` directly). Browse to
`http://localhost:5460` — by that name; see Browser access below.

Optionally add API keys to `.env.development` for remote providers (Anthropic,
OpenAI, Google). Keys are read from the environment only — restart the dev
server after changing one; `/capabilities` shows each provider's status.

### Browser access

`zzzd` answers a browser page only when the page's origin is in
`FUZ_ALLOWED_ORIGINS`, and it trusts whatever page is served there: it can't
tell which process holds a port, and the browser attaches the session cookie
to a request from any `localhost` port.

- **The dev origin is `http://localhost:5460`**, the one entry in
  `.env.development.example`. `vite.config.ts` pins the port with
  `strictPort`, so a second `vite dev` fails on the taken port instead of
  moving to one `zzzd` refuses. The port is zzz's own, not Vite's default
  (`5173`), which is the port another project's dev server holds whenever
  zzz's doesn't. That makes the origin zzz's in practice, not by
  construction: any local process can bind `5460` while zzz's dev server is
  down.
- **Open it as `localhost`.** Vite binds the address `localhost` resolves to,
  often `[::1]` alone, so `http://127.0.0.1:5460` may be another process's
  page and isn't listed.
- **`vite preview`** (`npm run preview`) is pinned to `5461` and isn't
  allowed by default; add `http://localhost:5461` to use it.
- **Another origin** — a different port, a LAN address, a hostname — goes in
  `FUZ_ALLOWED_ORIGINS`, comma-separated, each an exact `scheme://host[:port]`.
  `zzzd` refuses to boot on a malformed entry — a trailing slash, a missing
  scheme, a stray comma — naming it. A port wildcard (`http://localhost:*`)
  lets every page served on any local port act with your session, and a host
  wildcard (`https://*.example.com`) every page on a matching host, so `zzzd`
  refuses to boot on one unless `FUZ_ALLOW_ORIGIN_WILDCARDS=true` is set — the
  refusal says what each admits, and with the flag it logs that as a warning
  on every boot. A plain `http`
  origin that isn't loopback passes the gates but can't log in: the session
  cookie is `Secure`, which a browser accepts only over `https` or on
  loopback.

`.env.development` is created once and never rewritten, so a file written
for another dev port keeps two lines that name it. Set both to the template's
values:

```bash
PUBLIC_ZZZ_SERVER_PORT=5460
FUZ_ALLOWED_ORIGINS=http://localhost:5460
```

- **`PUBLIC_ZZZ_SERVER_PORT`** is the port the UI sends its RPC calls and
  file bytes to — the Vite server it was loaded from. `cargo xtask dev` sets
  it for the Vite it starts, along with `PUBLIC_ZZZ_SERVER_PROXIED_PORT` and
  `PUBLIC_ZZZ_WEBSOCKET_URL`, whatever the file says. A Vite started without
  xtask (`vite dev`, `gro dev`) reads the file, and refuses to start when the
  value isn't the port it serves on, naming the line.
- **`FUZ_ALLOWED_ORIGINS`** must admit `http://localhost:5460`, or `zzzd`
  refuses the UI's login, RPC calls, and WebSocket (403 `forbidden_origin`).
  Replace the line rather than adding to it: a loopback origin on a default
  Vite port left in the list is a port another project's dev server takes,
  and `zzzd` would trust its page.

`cargo xtask dev` prints a warning for each, saying what to change.

In production `zzzd` serves the UI itself, so the allowed origins are its
own — see Production build.

### PTY terminals

Terminal integration uses the `fuz_pty` Rust crate, a native dependency of
the `zzz_server` backend (no FFI indirection). Building the backend
(`cargo build -p zzz_server`) pulls it in. `fuz_pty` lives in a sibling
Rust workspace, which must be checked out alongside this repo. It is
Linux-only (kernel 4.13 or newer), so the backend builds on Linux only.

### Local tools

Recording and transcription use two programs the daemon runs as subprocesses.
Neither is bundled, and zzz builds and runs without them — each feature says
what's missing when it's used. `zzzd` looks for them once, at boot, so
restart it after installing one or changing a variable.

**`ffmpeg`** — for finalizing a recording (so it has a duration and seeks) and
for decoding audio before it's transcribed. Any build with the `fd` protocol
works (`ffmpeg -protocols` lists `fd`; current builds have it), and it
needs the muxers and decoders for what you record — Opus in WebM, for a
browser. A distribution's package is fine:

```bash
sudo apt install ffmpeg   # Debian / Ubuntu
```

`zzzd` uses the `ffmpeg` on its `PATH`; set `ZZZ_FFMPEG_BIN` (an absolute
path) to use another.

**whisper.cpp and a model** — for transcription, which runs entirely on your
machine. Build [whisper.cpp](https://github.com/ggml-org/whisper.cpp)'s
`whisper-cli` and download a Whisper model in its `ggml` format; zzz
downloads neither.

```bash
git clone https://github.com/ggml-org/whisper.cpp
cd whisper.cpp
cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF   # add -DGGML_VULKAN=1 or -DGGML_CUDA=1 for a GPU
cmake --build build --target whisper-cli
./models/download-ggml-model.sh base.en    # → models/ggml-base.en.bin
```

Then point the daemon at them — in `.env.development` for `cargo xtask dev`,
or `~/.zzz/.env` for the `zzz` CLI's daemon. Both must be absolute paths
(`zzzd` refuses to boot on a relative one; in `~/.zzz/.env`, `~/…` works):

```bash
ZZZ_WHISPER_CPP_BIN=/path/to/whisper.cpp/build/bin/whisper-cli   # or put whisper-cli on PATH
ZZZ_WHISPER_CPP_MODEL=/path/to/whisper.cpp/models/ggml-base.en.bin
```

There is no default model and no search for one: transcription is off until
`ZZZ_WHISPER_CPP_MODEL` names a file. The model's name (the file name without
`ggml-` and `.bin`) becomes part of each transcript's file name, so a
recording can hold one transcript per model. Larger models are slower and
more accurate; the `.en` ones are English-only.

The Vulkan build needs the Vulkan headers, a GLSL compiler, and the SPIR-V
headers (`libvulkan-dev`, `glslc`, and `spirv-headers` on Debian).

There is no switch that turns media off: transcription is off while
`ZZZ_WHISPER_CPP_MODEL` is unset, and recording, the byte routes, and
finalize are always there. An `ffmpeg` without the `fd` protocol fails
every run as `media_invalid`.

### Terminal emulator module

The `fuz_terminal` library (`src/lib/fuz_terminal/`) binds
[libghostty-vt](https://lib.ghostty.org/vt/), Ghostty's terminal emulator,
compiled to WebAssembly, and draws zzz's terminals with it. The module is
fetched from the app's static assets when a terminal first mounts, so the
app runs without it — everything but the terminal views, which show a
message saying how to build it (their processes still run, and their output
buffers). Building it needs [Zig](https://ziglang.org/download/)
0.17 (any 0.17.x release — libghostty-vt 1.0 builds with no other minor),
plus `curl`, `tar`, and `sha256sum`:

```bash
cargo xtask ghostty-vt   # → static/fuz_terminal/ghostty-vt.wasm (gitignored)
```

It downloads the pinned release's source and dependency tarballs into
`target/ghostty-vt/`, refuses either unless its sha256 matches the pin,
then builds offline from them (a couple of minutes cold). A later run
reuses the verified tarballs, and when the installed module is current for
the pinned version, feature set, and Zig, it's a no-op. `cargo clean`
removes the cache, not the module. `cargo xtask dev` runs this step before it
starts (warning instead of failing when it can't). The tests that load the
module are `src/test/fuz_terminal/**/*.wasm.test.ts` and
`src/test/TerminalView.wasm.test.ts`, run by the `fuz_terminal_wasm` vitest
project, which `vite.config.ts` defines only when the module is there — a
checkout without it runs everything else, with a one-line notice that the
project was skipped; the manifest and load checks that need no module
(against a manifest fixture) run in `unit`. CI builds the module before
`gro check`, and with `CI` set a missing module fails the run instead of
skipping those tests (except a cross-backend run, which has none of them).

## Commands

- `gro check` — typecheck, test, gen, format (CI adds `--lint --build --workspace`, which needs a clean git tree)
- `gro typecheck` — Type checking only (faster iteration)
- `gro test` (or `npm test`) — Run the Vitest unit tests; the
  `cross_backend_*` projects are excluded unless `FUZ_TEST_CROSS_BACKEND=1`
  (`npm run test:cross` sets it — ../crates/CLAUDE.md § Integration Tests)
- `gro test -- --watch` — Tests in watch mode
- `gro gen` — Run `*.gen.ts` generators (regenerate their outputs)
- `gro format` — Format with tsv
- `gro lint` — ESLint checking
- `gro build` — Production build
- `gro deploy` — Deploy to production

`cargo xtask dev` runs the dev server (the terminal module when it's missing
or stale, then the Rust backend + Vite frontend) — the user manages it; don't
start it yourself.

Three task runners, by role: **`gro`** for checks, build, gen, and tests
(`gro check` / `build` / `gen` / `test`); **`cargo xtask`** for the dev server and
env setup (`dev`, `dev-setup`, `prod-setup`), the release install (`install`), and the terminal emulator's wasm
module (`ghostty-vt`), and the release-binary audit (`check-release`); **`npm run`** for the package
scripts, notably `test:cross` (the Rust cross-process suites). `npm run dev`,
`npm run dev:setup`, and `npm run prod:setup` alias the matching `cargo xtask`
commands.

## Production build

There are two production targets:

- **Static-only** — `gro build` prerenders the SPA into `build/`, and `gro deploy`
  publishes it to a static host. adapter-static prerenders the
  fixed routes (`chats.html`, `about.html`, …) and writes `200.html`, an SPA
  shell for everything else (dynamic routes like `/chats/<id>` are never
  prerendered). With no Rust backend it renders only the about page;
  every other route says it needs the zzz daemon.
- **Full self-hosted** — the same `build/` SPA served by the Rust `zzz_server`
  daemon, which also serves `/api`. This is the complete app, and needs **both**
  a frontend build and a backend build (`gro build` only does the SPA).

The terminal emulator's module ships in `build/` only when it was built:
`gro build` copies `static/`, and `static/fuz_terminal/ghostty-vt.wasm` is
gitignored output of `cargo xtask ghostty-vt`. So whoever builds a release
needs Zig 0.17 and runs that step first; a build without it works, and its
terminals say the module is missing. `gro build`'s cache is keyed on the
commit, and the module is gitignored, so building it doesn't invalidate a
cached build: run `gro build --force_build` after building the module.
`zzzd` serves it as `application/wasm` (so the browser compiles it as it
downloads), and a missing one is a 404, never the SPA shell.

The `zzz` CLI is the way to run it on your own machine — it supplies the
environment, the bootstrap token, and the daemon's lifecycle (§ Through the
`zzz` CLI, next). Running `zzzd` bare, say under a process manager, is the
same build with those left to you:

```bash
cargo xtask prod-setup                      # .env.production (fresh cookie key) + .zzz/bootstrap_token — edit its other secrets
cargo xtask ghostty-vt                      # the terminal emulator module → static/ (needs Zig 0.17)
gro build --force_build                     # frontend → build/ (forced, to pick up the module)
cargo build -p zzz_server --release         # backend  → target/release/zzzd
./target/release/zzzd --static-dir build    # serve SPA + /api (port 4460; --port/ZZZ_PORT overrides)
```

`prod-setup` creates the one-shot admin token `FUZ_BOOTSTRAP_TOKEN_PATH`
names when it's missing — a re-run recreates one the daemon deleted once
used. Without that variable naming an existing token file, `zzzd` has no
way to create the first admin account.

`zzzd` reads its config from the **process environment** — it does _not_
load `.env.production` itself (unlike `cargo xtask dev`, which loads
`.env.development` and injects it into the child processes — the file's
non-blank values winning over any exported one, with a line per overridden
key — and the
`zzz` CLI, which supplies `~/.zzz/.env` with the exported values winning —
see below). Supply the env via your process manager, a systemd
`EnvironmentFile`, or, in a shell, `set -a && . ./.env.production && set +a`
before running. It requires `DATABASE_URL`, `SECRET_FUZ_COOKIE_KEYS`, and a
non-empty `FUZ_ALLOWED_ORIGINS` (it hard-fails at boot otherwise) — the
template lists `zzzd`'s own two origins, `http://localhost:4460` and
`http://127.0.0.1:4460`, which are the page it serves; change both with the
port. `--static-dir` (or `ZZZ_STATIC_DIR`) points it at the built frontend;
CLI flags win over env. It serves the exact file, then the prerendered
`{path}.html`, then the `200.html` shell, so reloads, deep links, and
dynamic routes load; `/api` and `/health` paths and missing `_app/` and
`fuz_terminal/` assets 404 instead. In production the SPA and API share one
origin, so `.env.production` leaves the `PUBLIC_ZZZ_SERVER_*` host/port and
`PUBLIC_ZZZ_WEBSOCKET_URL` empty: the UI derives its API and WebSocket URLs
from the page's origin, so one build works on whatever port `zzzd` serves it
from. `gro build` reads `.env.production` — the `PUBLIC_ZZZ_*` vars
(declared in `src/env.ts`) are baked in at build time, and each is optional:
unset reads as empty. Leave `PUBLIC_ZZZ_SERVER_PROTOCOL`,
`PUBLIC_ZZZ_SERVER_HOST`, `PUBLIC_ZZZ_SERVER_PORT`, and
`PUBLIC_ZZZ_WEBSOCKET_URL` empty or unset: a `PUBLIC_ZZZ_SERVER_PORT` that
isn't blank, or a non-empty `PUBLIC_ZZZ_WEBSOCKET_URL`, pins the build to
that fixed server instead of the page's origin.

### Through the `zzz` CLI

The `zzz` CLI runs the same daemon from its home, `~/.zzz/`:

```bash
createdb zzz            # the daemon's database (dev's is zzz_dev)
cargo xtask install     # build a release, install zzz + zzzd and the UI, then `zzz init`
zzz                     # start the daemon (detached) and open zzz (the browser, or a configured opener)
```

`cargo xtask install` builds the terminal emulator module when it can (as
`cargo xtask dev` does — without Zig 0.17 it warns, and the release's
terminals say the module is missing), then the UI (`gro build
--force_build`, which needs no `.env.production`: unset, every
`PUBLIC_ZZZ_*` var reads as empty, which is what a UI served by `zzzd`
wants) and `zzz` + `zzzd` (`cargo build --release`). It installs both
binaries into `~/.local/bin`, side by side since `zzz` finds `zzzd` beside
itself, and the UI into `~/.zzz/static`, each staged and renamed into place,
then runs `zzz init`, which creates `~/.zzz/`'s `config.json`, `.env` (with
a fresh cookie key), and `bootstrap_token` when missing and never touches
existing ones. It says so when `~/.local/bin` isn't on your `PATH`. The
installed copies stay apart from whatever you build next. On first run,
create the admin account with the token in `~/.zzz/bootstrap_token`.

`~/.zzz/.env` names `postgres://localhost/zzz`, and `.env.development`
`zzz_dev`, so dev's accounts and migrations never reach the daemon you use.
A `.env.development` whose `DATABASE_URL` names `zzz` shares the CLI
daemon's database; point it at `zzz_dev` (and `createdb zzz_dev`) to keep
them apart.

To upgrade, run `cargo xtask install` again, then `zzz daemon restart`: a
running daemon keeps serving the binary it started from, and `zzz` reuses
whatever daemon is recorded — it notes when that daemon's binary has been
replaced since it started, as `zzz daemon status` does.

The CLI passes `zzzd` its own environment with `~/.zzz/.env` filling the
gaps, runs it in `~/.zzz` (relative paths in `~/.zzz/.env` resolve there;
relative paths in the CLI's own environment resolve against where `zzz` runs), and
serves the UI from `ZZZ_STATIC_DIR` if set, else `~/.zzz/static` — the full
rules are in § The `zzz` CLI below.

## The `zzz` CLI

The Rust CLI (`crates/zzz`, argh; its modules in ./backend.md § Crates) manages
the daemon and opens the UI:

```bash
zzz                          # start daemon if needed, open zzz (the browser, or a configured opener)
zzz ~/dev/zzz                # open the project holding ~/dev/zzz, focused on its repo (a file also opens in a tab)
zzz daemon start             # start daemon (foreground)
zzz daemon stop              # stop the recorded daemon
zzz daemon restart           # stop it, then start one detached (a rebuilt zzzd, a changed ~/.zzz/.env)
zzz daemon status            # show daemon info (exit 0 running, 1 not responding, 3 not running, 4 unknown)
zzz status                   # the same report (--json for machine-readable output, on either)
zzz init                     # initialize ~/.zzz/ (--port <port> sets the port a new config.json records)
zzz open [path]              # the same as `zzz [path]`
zzz version                  # print the CLI's version (also --version / -v)
```

The global daemon runs on port 4460 with `~/.zzz/` as its home and working
directory. `zzz init` creates it (mode `0700`) with `config.json` (the port),
`.env` (the daemon's environment, mode `0600`, with a generated cookie key),
`bootstrap_token` (the one-shot admin token), `run/` (mode `0700`), and the
app directory `.zzz/` (so `~/.zzz/.zzz/`) — never overwriting an existing
file. The home also holds `static/` (the installed UI build), an optional
`bin/` (searched for `zzzd`), and in `run/` the daemon's record
(`daemon.json`), its log (`daemon.log`), and an opener's `opener.log`. The
daemon deletes
the token once the first admin exists; a later `zzz init` recreates it when
missing (say the database was dropped), and a running daemon picks it up on
restart, since it checks bootstrap availability once at boot. The CLI spawns
and discovers the `zzzd` daemon binary (the `[[bin]]` target of the
`zzz_server` crate) — `ZZZ_SERVER_BIN` (a relative value resolves against
the directory `zzz` runs in; one that isn't an executable file is an error,
not a fallback), else beside the resolved CLI executable (symlinks followed,
so a symlinked `zzz` finds the `zzzd` beside its target; this covers a dev
build: `target/debug/zzz` runs `target/debug/zzzd`), else `~/.zzz/bin/zzzd`,
then `zzzd` on `$PATH` — a candidate that isn't an executable file is skipped.
Never from the current directory (relative `$PATH` entries are skipped), so
running `zzz` inside an untrusted checkout can't execute its
`target/debug/zzzd` with your database URL and cookie key; finding none is an
error (`ZZZ_SERVER_BIN` must `exec` the server, not fork it — the listening socket
is checked on the spawned pid). Build both
with `cargo`: `cargo build -p zzz` (CLI) and `cargo build -p zzz_server`
(daemon → `zzzd`).

When the CLI starts `zzzd` it:

- **env** — passes its own environment, with `~/.zzz/.env` filling any
  variable that environment doesn't set (or sets blank — a blank value of
  a variable `zzzd` reads, or of a key `~/.zzz/.env` names, is never
  passed on: the CLI removes it from the child's env; so to disable a key
  `~/.zzz/.env` sets, comment it out there — an empty exported value
  doesn't override it), and
  `FUZ_ALLOWED_ORIGINS` defaulting to
  `http://localhost:<port>,http://127.0.0.1:<port>`. `DATABASE_URL` and
  `SECRET_FUZ_COOKIE_KEYS` must be set in one or the other. `.env` lines
  that aren't assignments are skipped with a warning naming their line
  numbers. When the environment overrides a `.env` key with a different
  value, a note names the key (never the value).
- **cwd** — runs it in `~/.zzz`. For the path-valued vars (`PUBLIC_ZZZ_DIR`,
  `PUBLIC_ZZZ_SCOPED_DIRS`, `ZZZ_ROOTS_OUTSIDE_HOME`,
  `FUZ_BOOTSTRAP_TOKEN_PATH`, `ZZZ_STATIC_DIR`,
  `ZZZ_FFMPEG_BIN`, `ZZZ_WHISPER_CPP_BIN`, `ZZZ_WHISPER_CPP_MODEL`) the
  CLI expands `~`; a relative value from `~/.zzz/.env` resolves against
  `~/.zzz`, and one from the CLI's own environment against the directory
  `zzz` runs in. The three tool vars are the exception to the first half:
  `zzzd` requires them absolute, so a relative one in `~/.zzz/.env` (which
  the CLI passes through as written) refuses to boot — write `~/…` or a full
  path there.
- **port** — `--port` (only `zzz daemon start` takes it: `zzz` reuses
  whatever daemon is recorded) > `ZZZ_PORT` > `zzz_config_port` in
  `~/.zzz/config.json` (written by `zzz init`, whose `--port` chooses it,
  only when the file is new) > 4460, passed as `--port`; the port must be free.
  Every source must be a port in `1..=65535`, and a `config.json` that
  exists must parse as a JSON object — otherwise it's an error naming the
  source (the file, for `config.json`), never a fallback.
- **UI** — `ZZZ_STATIC_DIR` if set (must be a directory), else
  `~/.zzz/static`, passed as `--static-dir`; neither is an error.

A daemon counts as started once the spawned process itself holds the
listening socket and answers `/health` (probed on `127.0.0.1`, bypassing any
`HTTP(S)_PROXY`); one that exits first fails the start at once (the detached
`zzz` start shows the tail of `~/.zzz/run/daemon.log`, mode `0600`). Until it
serves, a timeout or SIGINT/SIGTERM/SIGHUP stops the child (`SIGTERM`, then
`SIGKILL` after 10s) — no unrecorded daemon is left behind — and
`daemon.json` is written, atomically, only once it serves. `~/.zzz/run/daemon.json`
identifies the daemon by boot id, pid, **and** kernel start time, so a pid
reused by another process (or a record from before a reboot) is treated as
gone — never signalled — and the file is removed only while it still
records the same process: by `zzz daemon start` when its foreground daemon
exits, by `stop` (after stopping it, or once it's stale), by `zzz` (once it's
stale, or after stopping an unresponsive one), or by `status` once it's
stale. A `daemon.json` this zzz can't read — an older or newer zzz's, or a
corrupt one — is reported (with its pid, "stop it manually", when it names
one; a corrupt one usually doesn't, so "remove it once no daemon is running")
and never signalled, removed, or overwritten: `zzz` and `zzz daemon start`
refuse to start a daemon while it's there, `zzz daemon stop` refuses to
signal, and `status` reports the state unknown (exit 4). Once serving, foreground
`zzz daemon start` exits with zzzd's own status (0 on a clean stop, 128 + the
signal if one killed it); a signal during startup exits 128 + that signal, and
a startup failure exits 1. On a CPU the TLS provider can't run on, every
command that probes `/health` — `zzz`, `zzz <path>`, `daemon start`,
`restart`, and `status` — refuses before touching the daemon and exits 1
(for `status`, the same 1 as a daemon that isn't responding; the message
tells them apart): the probe is an HTTP client, and reqwest needs the
provider even for plain `http`. A usage or config error — a bad argument, a
non-UTF-8 one, an invalid port, a bad `config.json`, missing env, no `zzzd` —
exits 2 before any daemon is started (bare `zzz` looks for the recorded
daemon first, so it may already have stopped one that wasn't responding);
`--help` exits 0.

`zzz daemon restart` stops the recorded daemon as `stop` does (nothing, when
none runs), then starts one detached as `zzz` does — on the port `zzz` would
choose, so a daemon run with `zzz daemon start --port` may come back on
another. It checks the config, the env, and the `zzzd` binary first, so an
error there leaves the running daemon alone. `zzz` and `zzz daemon status`
note a daemon whose binary was replaced on disk since it started (a rebuild
or `cargo xtask install`), which keeps serving the old one until restarted.

`zzz <path>` expands `~`, resolves the path against the current directory,
and canonicalizes it before building the `/projects?open=<path>` URL —
a directory with a trailing `/`, a file as itself; a missing path is an
error. A load's `?open=` (`LocationSync`) opens it with
`path_open`, which calls `project_open`: the daemon resolves the
project holding it (a file, its parent's) — a trusted `repos.toml` above
it, else its git checkout, else the directory, with a path in none of the
registry's repos opening as its checkout or directory — says where it
rooted and why, and focuses the repo
holding the path (./projects.md § Projects). A file the
open indexed then opens in a tab; a directory, or a file the index skips
(an ignored one), shows the sidebar's projects view saying where it
landed. The daemon holds the opened directory and the project's root to its
root rules (§ Environment Variables → `ZZZ_ROOTS_OUTSIDE_HOME`): `zzz ~`, a
file directly in `~`, `/`, an ancestor of `$HOME`, or anything under
`/proc`, `/sys`, or `/dev` is refused (`root_not_allowed`), and any other
directory outside `$HOME` needs that list (`root_outside_home` without it).

`zzz` opens that URL in the browser (`xdg-open` / `open` / `start`) unless an
**opener** — an open command to run instead — is configured:

- **sources** — `opener` in `~/.zzz/config.json`, then `ZZZ_OPENER` in the
  CLI's own environment (`~/.zzz/.env` is the daemon's and isn't read for
  it). A blank value (or a config `null`) reads as unset and falls through to
  the next source, then to the browser.
- **shape** — in `config.json`, a string is the program alone (never split)
  and an array of strings is the program followed by its arguments, so flags
  need no shell parsing: `"opener": ["~/bin/my-opener", "--new-window"]`.
  Any other JSON type, an empty array, a non-string element, or a blank
  program (the array's first element) is an error naming the file.
  `ZZZ_OPENER` is the program alone.
- **program** — surrounding whitespace is trimmed and `~` expands; a relative
  path resolves against `~/.zzz` from `config.json` and against the directory
  `zzz` runs in from `ZZZ_OPENER`. A bare name (no `/` — `~name` included, as
  only `~` and `~/…` expand) is refused from both sources: `$PATH` isn't
  searched, and `zzz` never runs a same-named executable from whatever
  directory it's in — write `./name` for a file in that directory, or an
  absolute path. A bare name, or a program that isn't an executable file, is
  an error (exit 2), checked before any daemon is started — never a fallback
  to the browser, and a bad `config.json` opener doesn't fall back to
  `ZZZ_OPENER`.
- **launch** — the URL is the final argument, after the configured ones, and
  the program is executed directly: no shell sees the URL or the arguments.
  The URL is always its own argument, so a `--flag=<url>` form needs a
  wrapper script. It runs detached (its own process group, output in
  `~/.zzz/run/opener.log`, mode `0600`, emptied at each launch) in the
  directory `zzz` runs in, with the CLI's environment; the daemon's
  `~/.zzz/.env` values aren't added. `zzz` doesn't wait for it, so the opener's own exit status isn't
  checked; only a failure to start it is an error (exit 1).

`zzz` reads `config.json` for the opener on every run, so a file that isn't a
JSON object is an error (exit 2) even when a daemon is already running.

## Environment Variables

### Server (read by `zzz_server` at boot)

- `ZZZ_PORT` — HTTP server port (default 4460; `cargo xtask dev` uses 4461);
  the `--port` flag wins. Anything but a port in `1..=65535` refuses to
  boot. The bind address is always loopback — there is no `HOST` override.
- `ZZZ_STATIC_DIR` — directory of the built SPA to serve (`--static-dir`
  wins); must be a directory, or `zzzd` refuses to boot. Unset, `zzzd`
  serves no frontend (dev: Vite serves it)
- `FUZ_TRUSTED_PROXIES` — comma-separated trusted proxy IPs / CIDR ranges
  (`127.0.0.1,10.0.0.0/8,fe80::/10`) for `client_ip` resolution; unset
  trusts none, so the client IP is the TCP peer's, and a malformed entry
  refuses to boot. Set it when running behind a reverse proxy, so rate
  limiting and the audit log see the originating client rather than the
  proxy
- `ZZZ_FFMPEG_BIN` — the `ffmpeg` binary to run (see § Local tools); an
  absolute path to an executable file, or `zzzd` refuses to boot. Unset,
  `zzzd` uses the `ffmpeg` on its `PATH`
- `ZZZ_WHISPER_CPP_BIN` — whisper.cpp's `whisper-cli` binary to run, under
  the same rule. Unset, `zzzd` uses the `whisper-cli` on its `PATH`
- `ZZZ_WHISPER_CPP_MODEL` — the Whisper model file (`ggml-*.bin`)
  transcription loads; an absolute path to a file, or `zzzd` refuses to
  boot. There is no default and no search — unset, nothing is transcribed.
  zzz downloads no models
- `DATABASE_URL` — PostgreSQL connection (`postgres://`; required — unset or
  blank refuses to boot, naming it)
- `SECRET_FUZ_COOKIE_KEYS` — HMAC signing keys (min 32 chars; required,
  like `DATABASE_URL`); `__` separates keys for rotation — the first signs,
  all verify
- `FUZ_ALLOWED_ORIGINS` — the origins the UI is served from, checked against
  every browser request's `Origin` (required — `zzzd` refuses to boot on an
  absent or empty list, since an empty allowlist would refuse every browser
  request;
  the CLI defaults it to `http://localhost:<port>,http://127.0.0.1:<port>`).
  List exact ports: the session cookie reaches every port on `localhost`, so
  a wildcard (`http://localhost:*`) admits any page served on any local port
  to the WebSocket. Each entry is `scheme://host[:port]`, http or https; a
  malformed one (a trailing slash, a missing scheme, a stray comma, a
  scheme's default port written out, …) refuses to boot, naming the entry,
  and a wildcard port or host label refuses to boot, saying what it admits,
  unless `FUZ_ALLOW_ORIGIN_WILDCARDS=true` (exactly `true` or `false`),
  which boots it with that warning on every boot. The hosts it names are
  also the non-loopback `Host`s `zzzd` answers to (see ./architecture.md §
  Security posture)
- `FUZ_BOOTSTRAP_TOKEN_PATH` — One-shot admin bootstrap token path; `zzzd`
  expands a leading `~` itself, and a blank value refuses to boot
- `FUZ_DB_CHECKOUT_TIMEOUT_MS` — bound on the pool checkouts a request
  makes, in ms (default 5000, `1..=600000`; anything else refuses to boot);
  a failed checkout answers 503 `service_unavailable`, a failed query keeps
  its 500. `FUZ_DB_AUDIT_CHECKOUT_TIMEOUT_MS` (default 30000, same range)
  bounds the checkout behind each audit pool write instead — the
  failed-login row a request waits on included
- `PUBLIC_ZZZ_DIR` — Zzz app directory (default `.zzz`, a subdirectory of
  the daemon's working directory); must not be the working directory itself
  (under the CLI that's the daemon home, with `.env` and `bootstrap_token`)
  — `zzzd` refuses to boot on that. The check catches the daemon home only
  as the working directory: an explicit `PUBLIC_ZZZ_DIR` naming the absolute
  path of `~/.zzz` for a daemon run elsewhere (say `cargo xtask dev`) makes
  the home the app dir, whose filer indexes and broadcasts its `.env` —
  don't. It may sit outside `$HOME` without being allowlisted, but `/`,
  `$HOME` or an ancestor of it, a directory under `/proc`, `/sys`, or
  `/dev`, or one in a credential directory refuses to boot
- `PUBLIC_ZZZ_SCOPED_DIRS` — Comma-separated filesystem paths (`zzzd`
  doesn't expand `~`; the CLI does); each must pass the root rules (below
  `ZZZ_ROOTS_OUTSIDE_HOME`), and an entry that is, or is inside, a
  credential directory or a `.zzz` directory other than the app dir refuses
  to boot, naming the variable, the entry, and why. An entry that doesn't
  exist yet is checked as spelled, and refuses to boot if it has a `..`;
  it's checked again on its canonical path when its filer starts, and isn't
  indexed (with a warning) if that's refused or isn't the path the boot
  checked
- `ZZZ_ROOTS_OUTSIDE_HOME` — Comma-separated directories outside the home
  directory that roots (project roots, scoped dirs) may be at or inside,
  read like `PUBLIC_ZZZ_SCOPED_DIRS` (each resolved, blank entries skipped;
  `zzzd` doesn't expand `~`, the CLI does). Every root must otherwise be
  strictly inside `$HOME` — the daemon's `HOME` (or, unset, the password
  database's home), canonicalized at boot — and is never `/`, `$HOME` or an
  ancestor of it, or under `/proc`, `/sys`, or `/dev`, whatever this names:
  an entry naming one of those refuses to boot. A `$HOME` that can't be
  resolved, isn't a directory, or is `/` is no home — `zzzd` logs a warning
  and admits only what this names. `project_open` of a path whose project
  root or opened directory the rules refuse is `forbidden` with
  `root_outside_home` (this would admit it) or `root_not_allowed` (nothing
  would)
- `SECRET_ANTHROPIC_API_KEY` — Claude API key
- `SECRET_OPENAI_API_KEY` — OpenAI API key
- `SECRET_GOOGLE_API_KEY` — Google Gemini API key

`zzzd` reads a blank (empty or whitespace) value of any of its own path
vars as unset, the tool variables included — `PUBLIC_ZZZ_DIR` falls back
to `.zzz`, never `/`; the
spine's `FUZ_BOOTSTRAP_TOKEN_PATH` refuses a blank one — and fails to boot
on an empty or unresolvable path (a missing scoped dir is fine). It creates
the app directory (and missing parents, mode `0700`) at boot, and fails to
boot with the path in the error if it can't. A value that isn't valid UTF-8
fails boot too, rather than reading as unset — but a provider key, where
it reads as unset.

Its command line is `zzzd [--port <port>] [--static-dir <dir>]` (each value
also as `--flag=value`), or `zzzd db-status`, which reports the database's
migration state read-only (the spine's `run_db_status_cli`, reading only
`DATABASE_URL`); `-h` / `--help` prints that usage (exit 0), and an
unknown or malformed argument exits 2 with the usage on stderr rather than
being ignored. A `--static-dir` may be any path, UTF-8 or not. A boot failure
prints `error: <error chain>` and a hint to stderr and exits 2 for a
configuration error (env, a `DATABASE_URL` that doesn't parse, the
database's isolation setting), 1 otherwise.

PTY terminals spawned by the server don't get the `SECRET_*`, `FUZ_*`,
`ZZZ_*`, `PUBLIC_ZZZ_*`, `DATABASE_URL`, or `PORT` variables — they're
scrubbed from the child environment, which keeps them out of a shell's env
but isn't isolation (./terminals.md § Known limitations). A bare terminal
starts the daemon's `SHELL`, read at each spawn: an absolute path to an
executable file, else `sh` from `PATH` (a blank or non-UTF-8 value is `sh`
too); the UI runs a command line by typing it into a `sh`
(./terminals.md § Starting, restarting, and adopting).

`zzzd` reads only its process environment — it loads no env file. The `zzz`
CLI supplies it from `~/.zzz/.env`, where the **process env wins** (the file
fills gaps; see § The `zzz` CLI); `cargo xtask dev` from `.env.development`,
where the **file wins** — it's dev's source of truth, so a stale exported
`DATABASE_URL` can't redirect dev migrations, and xtask prints each
inherited key it overrides. In both, a blank value is unset: a template's
empty `SECRET_*_API_KEY=` line never clears an exported key. `zzzd` itself
follows the spine's stricter rule for `FUZ_ALLOW_ORIGIN_WILDCARDS`,
`FUZ_BOOTSTRAP_TOKEN_PATH`, and the `FUZ_DB_*_CHECKOUT_TIMEOUT_MS` pair,
refusing to boot on a blank one; the
CLI drops a blank exported one before it gets there, while `cargo xtask
dev` passes an inherited one through.
`.env.production` is what `gro build` reads for the `PUBLIC_ZZZ_*` vars, and
the template for running `zzzd` under a process manager (see § Production
build). The CLI itself also reads `ZZZ_SERVER_BIN` (the `zzzd` binary to
spawn) and `ZZZ_OPENER` (an open command to run instead of the browser — see
§ The `zzz` CLI).

### SvelteKit frontend vars (PUBLIC_ZZZ_\*)

Declared in `src/env.ts` (public and static, imported from `$app/env/public`),
so the build bakes them in. Each is optional — unset reads as empty, and
`src/lib/constants.ts` supplies the default.

- `PUBLIC_ZZZ_SERVER_PROTOCOL` — `http` or `https`
- `PUBLIC_ZZZ_SERVER_HOST` — Server hostname (frontend)
- `PUBLIC_ZZZ_SERVER_PORT` — the server the UI calls (dev: the Vite port,
  5460, which proxies `/api` — `cargo xtask dev` forces it, and `vite dev`
  refuses to start when it names any other port than the one it serves on:
  `src/lib/dev_server_port.ts`); empty → the page's own origin, which is how
  the production build (served by `zzzd` on any port) is configured
- `PUBLIC_ZZZ_SERVER_API_PATH` — API endpoint path
- `PUBLIC_ZZZ_WEBSOCKET_URL` — WebSocket URL (dev: `zzzd` directly); empty →
  `<API path>/ws` on the page's origin

`PUBLIC_ZZZ_SERVER_PROXIED_PORT` is dev-only and not baked in: `vite.config.ts`
reads it from the process env as the backend port its dev proxy targets
(`cargo xtask dev` forces 4461).

## Code Generation

The `*.gen.ts` files are hand-written generators; `gro gen` runs them and writes
their outputs. Edit the generators, never the outputs (each output carries a
`DO NOT EDIT` banner):

- `action_collections.gen.ts` (`src/lib/action_collections.ts`) —
  `ActionInputs` / `ActionOutputs` type maps + `ActionEventDatas`
- `action_metatypes.gen.ts` (`src/lib/action_metatypes.ts`) — the
  `ActionMethod` enum of every method, the narrow handler enums
  (`BackendRequestResponseMethod`, `BroadcastActionMethod`, …), the
  `FrontendActionsApi` interface
- `frontend_action_types.gen.ts` (`src/lib/frontend_action_types.ts`) —
  `TypedActionEvent` + `FrontendActionHandlers`
- `reference.gen.ts` (`docs/reference.md`) — Action-spec + cell-class reference lists

Run `gro gen` after changing `action_specs.ts` (or `cell_classes.ts`). `gro check`
fails if any output is stale. `action_specs.ts` and everything it imports stay
plain `.ts`, never a `.svelte.ts` module, so the generators load without the
Svelte compiler.

## File Naming

- `snake_case.ts` — TypeScript modules. Example: `helpers.ts`, `frontend_action_handlers.ts`
- `snake_case.svelte.ts` — Svelte 5 reactive state. Example: `chat.svelte.ts`
- `PascalCase.svelte` — Svelte components. Example: `ChatView.svelte`
- `snake_case.test.ts` — Test files (in `src/test/`). Example: `cell.svelte.base.test.ts`
- `*_types.ts` — Type definitions. Example: `cell_types.ts`
- `*_helpers.ts` — Utility functions. Example: `diskfile_helpers.ts`

### Component Naming

Components use `PascalCase` with domain prefixes:

- `Chat` — Chat UI. Examples: `ChatView`, `ChatListitem`
- `Diskfile` — File editor. Examples: `DiskfileEditorView`, `DiskfileExplorer`
- `Model` — Model management. Examples: `ModelListitem`, `ModelPickerDialog`
- `Part` — Content parts. Examples: `PartView`, `PartEditorForText`
- `Prompt` — Prompts. Examples: `PromptList`, `PromptListitem`
- `Terminal` — Terminals. Examples: `TerminalPanel`, `TerminalView`, `TerminalContextmenu`
- `Thread` — Threads. Examples: `ThreadList`, `ThreadContextmenu`
- `Turn` — Turns. Examples: `TurnView`, `TurnListitem`

## Extension Points

### Adding a New Cell

1. Define schema (in the `*.svelte.ts` file or a separate `*_types.ts`):

```typescript
export const MyThingJson = cell_json_schema(
	{
		name: with_default(string, ''),
		value: with_default(number, 0)
	},
	'MyThing'
);
```

2. Create the class (`src/lib/my_thing.svelte.ts`):

```typescript
export class MyThing extends Cell<typeof MyThingJson> {
	name: string = $state.raw()!;
	value: number = $state.raw()!;

	readonly doubled = $derived(this.value * 2);

	constructor(options: MyThingOptions) {
		super(MyThingJson, options);
		this.init(); // Must call at end
	}
}
```

3. Register in `src/lib/cell_classes.ts`, under the same name as the schema's
   `cell_class_name` (the registry's key — `constructor.name` is mangled by
   minification):

```typescript
export const cell_classes = {
	// ... existing classes
	MyThing
} satisfies Record<string, typeof Cell<any>>;
```

4. Run `gro gen` to regenerate `docs/reference.md`.

### Adding a New Action

1. Define the spec in `src/lib/action_specs.ts`:

```typescript
export const my_action_action_spec = {
	method: 'my_action',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' }, // or {account: 'none', actor: 'none'} for public
	side_effects: true, // false for read-only
	input: object({
		message: string
	}),
	output: object({
		result: string
	}),
	async: true,
	description: 'What this action does.'
} satisfies RequestResponseActionSpec;
```

   Then add it to `all_action_specs` at the bottom of the file.

2. Run `gro gen` to regenerate handler types.

3. Add frontend handler (`src/lib/frontend_action_handlers.ts`) — handlers go
   inside `create_frontend_action_handlers(frontend)` and reach app state via the
   closed-over `frontend` (the action event itself carries no `app`):

```typescript
my_action: {
  send_request: ({data: {input}}) => {
    console.log('sending:', input.message);
  },
  receive_response: ({data: {output}}) => {
    console.log('received:', output.result);
  },
  receive_error: ({data: {error}}) => {
    console.error('failed:', error);
  },
},
```

4. Add the backend handler in the Rust backend (`crates/zzz_server`): a spec
   builder in `zzz_action_specs/` and the handler fn in `handlers/`. Both
   HTTP RPC and WebSocket paths dispatch through the same `ActionRegistry`,
   so the handler is picked up on both transports. See ../crates/CLAUDE.md.

`zzzd` mounts no `_testing_*` action: the test-only backdoors are the
`testing_zzzd` binary's, behind the daemon-token gate (./backend.md § Crates).

### Streaming Handlers

For actions that push progress notifications back to the requester while
running, pair the `request_response` action with a companion
`remote_notification` action and name the companion in the `streams` field:

```typescript
export const my_long_job_action_spec = {
  method: 'my_long_job',
  kind: 'request_response',
  initiator: 'frontend',
  auth: {account: 'required', actor: 'none'},
  side_effects: true,
  streams: 'my_long_job_progress', // name of the companion notification
  input: object({...}),
  output: literal(null),
  async: true,
  description: 'Run a long job, streaming progress.',
} satisfies RequestResponseActionSpec;

export const my_long_job_progress_action_spec = {
  method: 'my_long_job_progress',
  kind: 'remote_notification',
  initiator: 'backend',
  auth: null,
  side_effects: true,
  input: object({...}),
  output: fuz_void, // `void as fuz_void` from `@fuzdev/fuz_schema/schema.ts`
  async: true,
  description: 'Streams a progress chunk for `my_long_job`.',
} satisfies RemoteNotificationActionSpec;
```

The backend handler sends progress chunks to the originating socket
(request-scoped) and terminates early when the socket closes;
`completion_create` + `completion_progress` is the worked example. Broadcasts
to all connected sockets (server-wide events like `filer_change` or
`project_changed`) go through the backend's realtime connection registry.
See ../crates/CLAUDE.md for the Rust handler patterns.

### Adding an Intent

A UI intent (./architecture.md § Intents) is a `local_call` spec:

1. **Spec** in `src/lib/action_specs.ts`: `kind: 'local_call'`, `initiator:
   'frontend'`, `auth: null`, `side_effects: true`, `async` (`false`
   unless it waits on the daemon or the disk — then the handler returns a
   promise, and an expected failure is a thrown `ThrownJsonrpcError`, which
   the caller gets as the `Result`'s error), a
   lowercase `label` (what the UI calls it), `version: 1`, a `history`
   (`layout`, `navigation`, or `none`), input and output schemas, a
   `description`, `satisfies IntentActionSpec`; add it to
   `all_intent_specs`. Name it domain-first (`tab_open`, `nav_toggle`);
   a name an RPC already has takes a different verb.
2. **`gro gen`**, then an `execute` handler in
   `create_frontend_action_handlers` that changes state through the cell's
   own method and returns the output — never through `app.intents`, which
   would record one gesture twice.
3. **Call** it from every driver as `app.intents.my_intent(input)`. Wrap it
   in a closure — `onclick={app.intents.x}` would pass the event as input.
4. **A palette command** in `create_palette_commands`
   (`src/lib/palette_commands.ts`) when the app's state can fill its input
   — with its own label where the bound input makes it more precise
   ("show the files as a tree").
5. **Bump `version`** when the input's meaning changes.

### Adding a New View

Create `src/routes/my_view/+page.svelte` — an empty declaration of the
view's location (a comment saying so): `LocationSync` opens its tab when
the URL names it. Add the route to `to_location_request`'s view routes
(`src/lib/location.ts`).

Add its name to `ViewName`, `EditorViewName`, and `ViewShowName`
(`src/lib/action_specs.ts`) — `view_show` goes by `ViewShowName` (a test
holds `ViewName` to the routes) — its body
as a branch of `ViewTabView`, and its entry to `VIEWS` (`src/lib/views.ts`)
— its label, icon, default home, what its tab's `id` names, and whether
it's experimental. The
rail's foot and the command palette list it from there; a view whose home
is the sidebar is among the rail's sidebar views instead (`SidebarViewName`,
a branch of `Sidebar`), and a route outside the workbench
(`is_workbench_route`) renders whole.

## Common Patterns

### State Access

```svelte
<script lang="ts">
	import { frontend_context } from '#lib/frontend.svelte.ts';

	const app = frontend_context.get();
	const { chats, models, prompts } = app;
</script>
```

### Collection Operations

```typescript
// Add
const chat = app.chats.add({ name: 'New Chat' });

// Get by ID
const chat = app.chats.items.by_id.get(id);

// Get by single index
const model = app.models.items.by_optional('name', 'gpt-5-2025-08-07'); // Model | undefined

// Query multi-index
const claude_models = app.models.items.where('provider_name', 'claude'); // ReadonlyArray<Model>

// Iterate
for (const chat of app.chats.items.values) {
	console.log(chat.name);
}
```

### Action Invocation

```typescript
// Request/response
const result = await app.api.completion_create({
  completion_request: {...},
  _meta: {progressToken: turn.id},
});

// UI intent (sync, see § Adding an Intent)
app.intents.palette_toggle();
```

### Component Pattern (Svelte 5)

```svelte
<script lang="ts">
	import type { Snippet } from 'svelte';

	const {
		title,
		children
	}: {
		title: string;
		children?: Snippet;
	} = $props();
</script>

<div class="my-component">
	<h2>{title}</h2>
	{#if children}
		{@render children()}
	{/if}
</div>
```

### Context Menus

```svelte
<script lang="ts">
	import Contextmenu from '@fuzdev/fuz_ui/Contextmenu.svelte';
	import ContextmenuEntry from '@fuzdev/fuz_ui/ContextmenuEntry.svelte';
</script>

<Contextmenu>
	{#snippet entries()}
		<ContextmenuEntry run={() => do_something()}>Action Label</ContextmenuEntry>
	{/snippet}
	<div>Right-click me</div>
</Contextmenu>
```

## Testing

Tests live in `src/test/` (not co-located). Split large suites by aspect with dot-separated names.

`src/test/sveltekit_env_setup.ts`, a vitest setup file, stubs the page global
that `$app/env/public` reads.
`src/test/logged_error_gate.ts`, a setup file of the unit and
`fuz_terminal_wasm` projects, installs fuz_app's logged-error gate: a test
fails on any error it logs (`console.error` or a `Logger`'s) unless it
declares it — `expect_logged_error(pattern)` for the error it provokes,
`allow_logged_error(pattern, reason)` for one it only tolerates. Don't
silence `console.error` with a spy.
`src/test/log_off.ts`, beside it, turns every `Logger` off, so no test spies on
`console.log` to quiet it. The DOM tests mount through `mount_in_app`
(`mount_test_helpers.ts`), a test answers for the daemon with `stub_app_api`
(`api_test_helpers.ts`), typed by the real client, or `install_fake_disk`
(`diskfile_test_helpers.ts`), and the cross-backend suites share
`cross_backend/zzz_cross_helpers.ts`.

```bash
gro test                                    # all tests
gro test -- --watch                         # watch mode
gro test -- src/test/cell.svelte.base.test.ts  # specific file
```

The cross-backend suites (`npm run test:cross`, see ../crates/CLAUDE.md) run
against a real daemon, which inherits the environment they're started in;
its local-tool settings (`ZZZ_FFMPEG_BIN`, `ZZZ_WHISPER_CPP_BIN`,
`ZZZ_WHISPER_CPP_MODEL`) come from that environment, else from the
checkout's `.env.development`, so a machine set up for `cargo xtask dev`
runs them with no extra exports. The media tests there use whatever tools that environment has and skip the rest:
without `ffmpeg` the finalize tests skip, and without `ffprobe` their
duration checks do; without whisper.cpp plus `ZZZ_WHISPER_CPP_MODEL` the
transcription tests skip. A skip
doesn't pass the suite: a sentinel test per tool fails naming what's missing,
unless `ZZZ_TEST_ALLOW_NO_FFMPEG=1` or `ZZZ_TEST_ALLOW_NO_WHISPER=1` accepts
its skips. Without the tools in `.env.development`:

```bash
ZZZ_WHISPER_CPP_BIN=/path/to/whisper-cli \
ZZZ_WHISPER_CPP_MODEL=/path/to/ggml-base.en.bin \
npm run test:cross
```

On a machine without the speech tools:

```bash
ZZZ_TEST_ALLOW_NO_WHISPER=1 npm run test:cross
```

CI runs these suites nightly (`.github/workflows/cross-backend.yml`), on
pglet and then on PostgreSQL, with both tools set up. Its model is
whisper.cpp's own `models/for-tests-ggml-tiny.en.bin`, which has no weights
and is enough for these tests.

### Test Pattern

Uses Vitest with `test` and `assert` (which narrows types):

```typescript
import { test, assert } from 'vitest';

import { providers_default, models_default } from '#lib/config_defaults.ts';

test('all model provider_names exist in providers_default', () => {
	const model_provider_names = new Set(models_default.map((model) => model.provider_name));
	const provider_names = new Set(providers_default.map((provider) => provider.name));

	for (const provider_name of model_provider_names) {
		assert.ok(
			provider_names.has(provider_name),
			`Provider "${provider_name}" does not exist in providers_default`
		);
	}
});
```

### Test File Naming

- `module.test.ts` — `action_event.test.ts`; the name matches the module,
  `.svelte.` included (`reactive_helpers.svelte.test.ts`)
- `module.aspect.test.ts` — `cell.svelte.base.test.ts`,
  `cell.svelte.decoders.test.ts`,
  `indexed_collection.svelte.queries.test.ts`

## Code Style

### Naming

- Variables/functions — `snake_case`. Example: `send_message`, `user_input`
- Classes — `PascalCase`. Example: `ChatView`, `ActionDispatcher`
- Types/interfaces — `PascalCase`. Example: `ChatOptions`, `ActionSpec`
- Schemas — `PascalCase`. Example: `ChatJson`, `CompletionRequest`
- Private fields — `#field`. Example: `#internal_state`

### Code Markers

- `// @slop [Model]` — LLM-generated code needing review
- `// TODO` — Work item
- `// TODO @many` — Affects multiple locations
- `// TODO @api` — API design question
- `// TODO @db` — Database-related

### Import Order

1. External packages (`svelte`, `@fuzdev/fuz_schema`, etc.)
2. Subpath imports and SvelteKit modules (`#lib/...`, `$app/...`)
3. Relative imports (`./...`)

```typescript
import { object, string } from '@fuzdev/fuz_schema/schema.ts';
import { SvelteMap } from 'svelte/reactivity';

import { Cell } from '#lib/cell.svelte.ts';
import type { Frontend } from '#lib/frontend.svelte.ts';

import { helper_function } from './helpers.ts';
```

Imports use the real source extension (`.ts` / `.svelte.ts` / `.svelte`) —
library code (`src/lib`) imports relative, while `src/routes` and `src/test`
use the `#lib/*` / `#routes/*` subpath imports from `package.json`.

### Svelte 5 Runes in State Classes

```typescript
// Schema fields — $state.raw()! by default, initialized by Cell.init()
name: string = $state.raw()!;

// $state()! only for arrays/objects mutated in place (push, splice, etc.)
thread_ids: Array<Uuid> = $state()!;

// Derived values
readonly doubled = $derived(this.count * 2);
readonly complex = $derived.by(() => expensiveCalculation(this.count));
```

No `$effect` in Cell classes — effects belong in Svelte components only.

A Cell's `$derived` fields are owned by the effect running when it's
constructed, so a Cell that outlives a component is never constructed in its
init, `onMount`, or an `$effect` directly: wrap the construction in `create_detached`
(`reactive_helpers.svelte.ts`) — or its deriveds can freeze when the component
unmounts. Event handlers and async code are safe.

### Error Handling

```typescript
// Structured JSON-RPC errors
throw jsonrpc_errors.invalid_params('Missing required field');
// zzz's own codes (`ai_provider_error`, raised by `zzzd`) are in `zzz_jsonrpc_errors.ts`

// Let ThrownJsonrpcError bubble through
if (error instanceof ThrownJsonrpcError) {
	throw error;
}
```
