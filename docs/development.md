# Development

Development workflow, extension points, and common patterns.

## Setup

Requires Node (>=26.15), the Rust toolchain pinned in `rust-toolchain.toml`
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
  down. `src/test/cross_backend/dev_origins.cross.test.ts` runs a backend on
  the template's list.
- **Open it as `localhost`.** Vite binds the address `localhost` resolves to,
  often `[::1]` alone, so `http://127.0.0.1:5460` may be another process's
  page and isn't listed.
- **`vite preview`** (`npm run preview`) is pinned to `5461` and isn't
  allowed by default; add `http://localhost:5461` to use it.
- **Another origin** — a different port, a LAN address, a hostname — goes in
  `FUZ_ALLOWED_ORIGINS`, comma-separated, each an exact `scheme://host[:port]`.
  The value replaces the list, so name every origin you use.
  `zzzd` refuses to boot on a malformed entry — a trailing slash, a missing
  scheme, a stray comma — naming it. A port wildcard (`http://localhost:*`)
  lets every page served on any local port act with your session, and a host
  wildcard (`https://*.example.com`) every page on a matching host, which the
  `Host` gate then answers to as well (./architecture.md § Security posture),
  so `zzzd` refuses to boot on one unless `FUZ_ALLOW_ORIGIN_WILDCARDS=true`
  is set — the refusal says what each admits, and with the flag it logs that
  as a warning on every boot. A plain `http`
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
the `zzz_server` backend. Building the backend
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
  shell for everything else. Dynamic routes like `/chats/<id>` are never
  prerendered. With no Rust backend it renders only the about page;
  every other route says it needs the zzz daemon.
- **Full self-hosted** — the same `build/` SPA served by the Rust `zzz_server`
  daemon, which also serves `/api`. This is the complete app, and needs **both**
  a frontend build and a backend build (`gro build` only does the SPA).

The terminal emulator's module ships in `build/` only when it was built
first. `gro build` copies `static/`, where the module
(`static/fuz_terminal/ghostty-vt.wasm`) is gitignored output of
`cargo xtask ghostty-vt`. Before building a release, run that step, which
needs Zig 0.17. A build without the module works, and its terminals say the
module is missing.

After building the module, run `gro build --force_build`. `gro build`'s cache
is keyed on the commit, and the module is gitignored, so building it doesn't
invalidate a cached build.

`zzzd` serves the module as `application/wasm`, so the browser compiles it as
it downloads. A missing module is a 404, never the SPA shell.

On your own machine, run the full build with the `zzz` CLI (§ Through the
`zzz` CLI). It supplies the environment, the bootstrap token, and the daemon's
lifecycle.

### Running `zzzd` directly

Running `zzzd` bare, say under a process manager, is the same build with the
environment, the token, and the lifecycle left to you:

```bash
cargo xtask prod-setup                      # .env.production (fresh cookie key) + .zzz/bootstrap_token — edit its other secrets
cargo xtask ghostty-vt                      # the terminal emulator module → static/ (needs Zig 0.17)
gro build --force_build                     # frontend → build/ (forced, to pick up the module)
cargo build -p zzz_server --release         # backend  → target/release/zzzd
./target/release/zzzd --static-dir build    # serve SPA + /api (port 4460; --port/ZZZ_PORT overrides)
```

**The first admin.** `zzzd` creates the first admin account only with a
one-shot token, in the file `FUZ_BOOTSTRAP_TOKEN_PATH` names. `prod-setup`
creates that file when it's missing. The daemon deletes the token once it's
used, and running `prod-setup` again recreates it.

**The server's environment.** `zzzd` reads its config from the **process
environment**, and does _not_ load `.env.production` itself (§ Environment
Variables). Supply the variables from your process manager or a systemd
`EnvironmentFile`. In a shell, run
`set -a && . ./.env.production && set +a` first. `zzzd` fails at boot without:

- `DATABASE_URL`
- `SECRET_FUZ_COOKIE_KEYS`
- a non-empty `FUZ_ALLOWED_ORIGINS`. The template lists `zzzd`'s own two
  origins, `http://localhost:4460` and `http://127.0.0.1:4460`, which are the
  page it serves. If you change the port, change both.

**The built frontend.** `--static-dir` (or `ZZZ_STATIC_DIR`) points `zzzd` at
it. CLI flags win over env. For each path, `zzzd` serves the first of these
that exists, so reloads, deep links, and dynamic routes load:

1. the exact file
2. the prerendered `{path}.html`
3. the `200.html` shell

Unknown paths under `/api` and `/health`, and missing `_app/` and
`fuz_terminal/` assets, 404 instead of getting the shell.

**The frontend's variables.** `gro build` reads `.env.production` and bakes in
the `PUBLIC_ZZZ_*` vars that `src/env.ts` declares. Each is optional, and unset
reads as empty. In production the SPA and API share one origin, so leave these
empty or unset, as the template does:

- `PUBLIC_ZZZ_SERVER_PROTOCOL`
- `PUBLIC_ZZZ_SERVER_HOST`
- `PUBLIC_ZZZ_SERVER_PORT`
- `PUBLIC_ZZZ_WEBSOCKET_URL`

The UI then derives its API and WebSocket URLs from the page's origin, and one
build works on whatever port `zzzd` serves it from. A `PUBLIC_ZZZ_SERVER_PORT`
that isn't blank, or a non-empty `PUBLIC_ZZZ_WEBSOCKET_URL`, pins the build to
that fixed server instead.

### Through the `zzz` CLI

The `zzz` CLI runs the same daemon from its home, `~/.zzz/`:

```bash
createdb zzz            # the daemon's database (dev's is zzz_dev)
cargo xtask install     # build a release, install zzz + zzzd and the UI, then `zzz init`
zzz                     # start the daemon (detached) and open zzz (the browser, or a configured opener)
```

On first run, create the admin account with the token in
`~/.zzz/bootstrap_token`.

`cargo xtask install` takes these steps:

1. It builds the terminal emulator module when it can, as `cargo xtask dev`
   does. Without Zig 0.17 it warns, and the release's terminals say the module
   is missing.
2. It builds the UI with `gro build --force_build`. This needs no
   `.env.production`: unset, every `PUBLIC_ZZZ_*` var reads as empty, which is
   what a UI served by `zzzd` wants.
3. It builds `zzz` and `zzzd` with `cargo build --release`.
4. It installs both binaries into `~/.local/bin`, side by side since `zzz`
   finds `zzzd` beside itself, and the UI into `~/.zzz/static`. Each is staged
   and renamed into place.
5. It runs `zzz init`, which creates `config.json`, `.env` (with a fresh cookie
   key), and `bootstrap_token` in `~/.zzz/` when they're missing. It never
   touches existing ones.

The command says so when `~/.local/bin` isn't on your `PATH`. The installed
copies stay apart from whatever you build next.

**Separate databases.** `~/.zzz/.env` names `postgres://localhost/zzz`, and
`.env.development` names `zzz_dev`, so dev's accounts and migrations never
reach the daemon you use. A `.env.development` whose `DATABASE_URL` names `zzz`
shares the CLI daemon's database. To keep them apart, point it at `zzz_dev` and
run `createdb zzz_dev`.

**Upgrading.** Run `cargo xtask install` again, then `zzz daemon restart`. A
running daemon keeps serving the binary it started from, and `zzz` reuses
whatever daemon is recorded. Both `zzz` and `zzz daemon status` note when that
daemon's binary has been replaced since it started.

The rules for the daemon's environment, working directory, port, and UI are in
§ The `zzz` CLI below.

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

### The daemon's home

The global daemon runs on port 4460 with `~/.zzz/` as its home and working
directory. `zzz init` creates the home (mode `0700`), never overwriting an
existing file, with:

- `config.json` — the port
- `.env` — the daemon's environment, mode `0600`, with a generated cookie key
- `bootstrap_token` — the one-shot admin token
- `run/` — mode `0700`
- `.zzz/` — the app directory (so `~/.zzz/.zzz/`)

The home also holds:

- `static/` — the installed UI build
- `bin/` — optional, searched for `zzzd`
- in `run/`, the daemon's record (`daemon.json`), its log (`daemon.log`), and
  an opener's `opener.log`

The daemon deletes the token once the first admin exists. If you need another,
say because the database was dropped, `zzz init` recreates a missing one. A
running daemon picks it up on restart, since it checks bootstrap availability
once at boot.

### Finding `zzzd`

The CLI spawns the `zzzd` daemon binary, the `[[bin]]` target of the
`zzz_server` crate. It looks for it in this order:

1. `ZZZ_SERVER_BIN`. A relative value resolves against the directory `zzz` runs
   in. One that isn't an executable file is an error, not a fallback.
2. Beside the resolved CLI executable. Symlinks are followed, so a symlinked
   `zzz` finds the `zzzd` beside its target. This covers a dev build:
   `target/debug/zzz` runs `target/debug/zzzd`.
3. `~/.zzz/bin/zzzd`.
4. `zzzd` on `$PATH`.

After `ZZZ_SERVER_BIN`, a candidate that isn't an executable file is skipped.
Finding none is an error.

The CLI never searches the current directory, and skips relative `$PATH`
entries. So running `zzz` inside an untrusted checkout can't execute its
`target/debug/zzzd` with your database URL and cookie key.

`ZZZ_SERVER_BIN` must `exec` the server, not fork it, since the listening
socket is checked on the spawned pid.

Build both with `cargo`: `cargo build -p zzz` (CLI) and
`cargo build -p zzz_server` (daemon → `zzzd`).

### What the daemon starts with

**Environment.** The CLI passes `zzzd` its own environment, and `~/.zzz/.env`
fills in any variable that environment doesn't set or sets blank.

- `DATABASE_URL` and `SECRET_FUZ_COOKIE_KEYS` must be set in one or the other.
- `FUZ_ALLOWED_ORIGINS` defaults to
  `http://localhost:<port>,http://127.0.0.1:<port>`.
- A blank value is never passed on for a variable `zzzd` reads or a key
  `~/.zzz/.env` names: the CLI removes it from the child's env. An empty
  exported value therefore doesn't override a key `~/.zzz/.env` sets. To
  disable that key, comment it out there.
- When the environment overrides a `.env` key with a different value, a note
  names the key, never the value.
- `.env` lines that aren't assignments are skipped, with a warning naming their
  line numbers.

**Working directory and paths.** The CLI runs `zzzd` in `~/.zzz`. It expands
`~` in the path-valued vars: `PUBLIC_ZZZ_DIR`, `PUBLIC_ZZZ_SCOPED_DIRS`,
`ZZZ_ROOTS_OUTSIDE_HOME`, `FUZ_BOOTSTRAP_TOKEN_PATH`, `ZZZ_STATIC_DIR`,
`ZZZ_FFMPEG_BIN`, `ZZZ_WHISPER_CPP_BIN`, and `ZZZ_WHISPER_CPP_MODEL`. A relative
value resolves by where it was written:

- from the CLI's own environment, against the directory `zzz` runs in
- from `~/.zzz/.env`, against `~/.zzz`

The last three, the local tools, are the exception in `~/.zzz/.env`. `zzzd`
requires them absolute, and the CLI passes a relative one from that file through
as written, so the daemon refuses to boot. Write `~/…` or a full path there.

**Port.** The CLI passes `--port` to `zzzd`, from the first of these that's
set:

1. `--port`, which only `zzz daemon start` takes, since `zzz` reuses whatever
   daemon is recorded
2. `ZZZ_PORT`
3. `zzz_config_port` in `~/.zzz/config.json`. `zzz init` writes it, from its own
   `--port` when given, only when the file is new.
4. 4460

The port must be free. Every source must be a port in `1..=65535`, and a
`config.json` that exists must parse as a JSON object. Otherwise it's an error
naming the source (the file, for `config.json`), never a fallback.

**UI.** The CLI passes `--static-dir`: `ZZZ_STATIC_DIR` if set, which must be a
directory, else `~/.zzz/static`. Having neither is an error.

### Startup and the daemon's record

A daemon counts as started once the spawned process itself holds the listening
socket and answers `/health`. The CLI probes `/health` on `127.0.0.1`,
bypassing any `HTTP(S)_PROXY`. Until the daemon serves:

- A daemon that exits fails the start at once. The detached `zzz` start shows
  the tail of `~/.zzz/run/daemon.log` (mode `0600`).
- A timeout, or SIGINT, SIGTERM, or SIGHUP, stops the child: `SIGTERM`, then
  `SIGKILL` after 10s. No unrecorded daemon is left behind.

Once the daemon serves, the CLI writes `~/.zzz/run/daemon.json`, atomically. It
identifies the daemon by boot id, pid, **and** kernel start time. A pid reused
by another process, or a record from before a reboot, is treated as gone and
never signalled.

The file is removed only while it still records the same process:

- by `zzz daemon start`, when its foreground daemon exits
- by `zzz daemon stop`, after stopping the daemon, or once the record is stale
- by `zzz`, once the record is stale, or after stopping an unresponsive daemon
- by `status`, once the record is stale

A `daemon.json` this zzz can't read, an older or newer zzz's or a corrupt one,
is never signalled, removed, or overwritten. The CLI reports it, with its pid
and "stop it manually" when it names one. A corrupt one usually doesn't, and
the report says "remove it once no daemon is running". While the file is there:

- `zzz` and `zzz daemon start` refuse to start a daemon
- `zzz daemon stop` refuses to signal
- `status` reports the state unknown (exit 4)

### Exit codes

`--help` exits 0. `zzz daemon status` has codes of its own, in the command list
above.

- **2** — a usage or config error: a bad argument, a non-UTF-8 one, an invalid
  port, a bad `config.json`, missing env, no `zzzd`. It exits before any daemon
  is started. Bare `zzz` looks for the recorded daemon first, so it may already
  have stopped one that wasn't responding.
- **1** — any other failure, a failed start among them.
- **128 + the signal** — a signal during startup.
- **`zzzd`'s own status** — foreground `zzz daemon start`, once serving: 0 on a
  clean stop, 128 + the signal if one killed it.

On a CPU the TLS provider can't run on, every command that probes `/health`
refuses before touching the daemon and exits 1: `zzz`, `zzz <path>`,
`daemon start`, `restart`, and `status`. The probe is an HTTP client, and
reqwest needs the provider even for plain `http`. For `status`, 1 is also the
code for a daemon that isn't responding; the message tells them apart.

### Restarting

`zzz daemon restart` stops the recorded daemon as `stop` does, or does nothing
when none runs. It then starts one detached, as `zzz` does. It checks the
config, the env, and the `zzzd` binary first, so an error there leaves the
running daemon alone.

The new daemon takes the port `zzz` would choose. A daemon run with
`zzz daemon start --port` may come back on another.

`zzz` and `zzz daemon status` note a daemon whose binary was replaced on disk
since it started, by a rebuild or `cargo xtask install`. That daemon keeps
serving the old binary until restarted.

### Opening a path

`zzz <path>` expands `~`, resolves the path against the current directory, and
canonicalizes it. A missing path is an error. It then builds the
`/projects?open=<path>` URL, a directory with a trailing `/` and a file as
itself.

When the page loads, `LocationSync` opens the `?open=` path with `path_open`,
which calls `project_open`. The daemon resolves the project holding the path (a
file, its parent's):

1. a trusted `repos.toml` above it, unless the path is below the registry's
   root but in none of its repos
2. else its git checkout
3. else the directory

It says where it rooted and why, and focuses the repo holding the path. The full
rules, including when a registry refuses the open, are in ./projects.md
§ Projects.

A file the open indexed then opens in a tab. A directory, or a file the index
skips (an ignored one), shows the sidebar's projects view saying where it
landed.

The daemon holds the opened directory and the project's root to its root rules
(§ Environment Variables → `ZZZ_ROOTS_OUTSIDE_HOME`):

- `zzz ~`, a file directly in `~`, `/`, an ancestor of `$HOME`, or anything
  under `/proc`, `/sys`, or `/dev` is refused (`root_not_allowed`).
- Any other directory outside `$HOME` needs that list (`root_outside_home`
  without it).

### The opener

`zzz` opens the daemon's URL, with any `?open=` path, in the browser
(`xdg-open` / `open` / `start`) unless an **opener**, an open command to run
instead, is configured.

**Sources.** `zzz` takes `opener` in `~/.zzz/config.json`, then `ZZZ_OPENER` in
the CLI's own environment. `~/.zzz/.env` is the daemon's and isn't read for it.
A blank value, or a config `null`, reads as unset and falls through to the next
source, then to the browser.

**Shape.** In `config.json`, a string is the program alone, never split. An
array of strings is the program followed by its arguments, so flags need no
shell parsing: `"opener": ["~/bin/my-opener", "--new-window"]`. Any other JSON
type, an empty array, a non-string element, or a blank program (the array's
first element) is an error naming the file. `ZZZ_OPENER` is the program alone.

**Program.** Surrounding whitespace is trimmed and `~` expands. A relative path
resolves against `~/.zzz` from `config.json`, and against the directory `zzz`
runs in from `ZZZ_OPENER`.

A bare name, one with no `/`, is refused from both sources. `~name` counts as
one, since only `~` and `~/…` expand. `$PATH` isn't searched, and `zzz` never
runs a same-named executable from whatever directory it's in. Write `./name`
for a file in that directory, or an absolute path.

A bare name, or a program that isn't an executable file, is an error (exit 2),
checked before any daemon is started. It never falls back to the browser, and a
bad `config.json` opener doesn't fall back to `ZZZ_OPENER`.

**Launch.** The URL is the final argument, after the configured ones. The
program is executed directly, so no shell sees the URL or the arguments. The
URL is always its own argument, so a `--flag=<url>` form needs a wrapper
script.

The opener runs detached, in its own process group and in the directory `zzz`
runs in. It gets the CLI's environment, without the daemon's `~/.zzz/.env`
values. Its output goes to `~/.zzz/run/opener.log` (mode `0600`), emptied at
each launch. `zzz` doesn't wait for it, so the opener's own exit status isn't
checked; only a failure to start it is an error (exit 1).

`zzz` reads `config.json` for the opener on every run. A file that isn't a JSON
object is therefore an error (exit 2) even when a daemon is already running.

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
- `RUST_LOG` — the log filter, `tracing`'s directives (`debug`,
  `info,zzz_server=debug`). Unset or empty, or when it doesn't parse (which a
  line on stderr says), it's `info`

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

Files are named as the [fuz-stack skill](https://docs.fuz.dev/skills/fuz-stack)
says. The suffixes:

- `*.svelte.ts` — Svelte 5 reactive state. Example: `chat.svelte.ts`
- `*_types.ts` — Type definitions. Example: `cell_types.ts`
- `*_helpers.ts` — Utility functions. Example: `diskfile_helpers.ts`

### Component Naming

Components take a domain prefix:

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

Components and runes follow the [fuz-stack skill](https://docs.fuz.dev/skills/fuz-stack).
A Cell's fields are ./architecture.md § Creating a Cell, and what keeps its
deriveds from freezing is § Cells outlive components there. A Cell class has
no `$effect`: effects belong in components.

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
File names, structure, and assertions follow the
[fuz-stack skill](https://docs.fuz.dev/skills/fuz-stack)'s testing patterns.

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
gro test cell.svelte.base                   # files whose path contains the pattern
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

## Code Style

### Naming

Names follow the [fuz-stack skill](https://docs.fuz.dev/skills/fuz-stack).
Private fields are `#field`. Example: `#internal_state`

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
