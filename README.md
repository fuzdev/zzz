# Zzz

[<img src="/static/logo.svg" alt="three sleepy z's" align="right" width="192" height="192">](https://github.com/fuzdev/zzz)

> nice web things for the tired 💤 experimental

> ⚠️ **Not ready for production.** Zzz is an early pre-release that does not
> persist your chats, prompts, or open projects yet.

Zzz, pronounced "zees" like bees,
is a software garage for power users and devs.
The idea is to make an integrated cross-platform environment that adapts to
your needs and intent while remaining fully open and aligned to you.
It's both a customizable web UI and local-first backend for power users,
and a flexible tool for crafting UX-maximizing websites
with a streamlined developer experience, eventually accessible to non-coders (hence all the AI).

This is an early stage project and the ideas are still developing -
see the issues and [discussions](https://github.com/fuzdev/zzz/discussions).

Zzz is part of the [Fuz stack](https://www.fuz.dev/stack)
([intro post](https://www.fuz.dev/blog/1-fuz-is-a-free-software-stack-for-human-agency), [@fuzdev](https://github.com/fuzdev)).

AI disclosure: much of this codebase is LLM-generated with uneven human review.

## Setup

This project is in its early stages, and installing it
currently requires some basic technical skills.
Eventually there will be a desktop app but
for now you'll need Node (>=26.15), the Rust toolchain pinned in
`rust-toolchain.toml` (for the backend; rustup installs it automatically),
PostgreSQL, and Git to clone the repo.

Running Zzz locally — in development with `cargo xtask dev`, or self-hosted through
the `zzz` CLI (`createdb zzz && cargo xtask install`, then `zzz`; see
[docs/development.md § Through the `zzz` CLI](docs/development.md#through-the-zzz-cli)) — is the supported way to use it right now.
It also builds as a static site via SvelteKit's static adapter, which shows only the about page
without a daemon; the full app is served by the Rust `zzz_server` backend.

> The Rust backend depends on sibling crates from the fuz, fuz_repos, and
> pglet workspaces via path dependencies (including the native `fuz_pty`
> terminal crate). They must be checked out alongside this repo for `cargo build` to
> succeed; until they're published, building from a bare clone isn't yet
> reproducible.

> Developing on Windows
> requires something like [WSL](https://learn.microsoft.com/en-us/windows/wsl/install).

After cloning, from the project root:

```bash
# 1. Create the PostgreSQL database the backend connects to
createdb zzz_dev

# 2. Generate .env.development (idempotent — safe to re-run)
cargo xtask dev-setup

# 3. Install Node dependencies
npm install

# 4. Build the Rust backend and start everything (backend + Vite frontend)
cargo xtask dev
```

You can edit `.env.development` with your API keys
(restart `cargo xtask dev` to pick them up).

Recording and transcribing audio use `ffmpeg` and
[whisper.cpp](https://github.com/ggml-org/whisper.cpp), both optional and
neither bundled — [docs/development.md](docs/development.md) § Local tools has
the setup.

Terminals need [Zig](https://ziglang.org/download/) 0.17 to build their
emulator module; without it everything else runs.

Browse to `http://localhost:5460`.

On first run Zzz has no account yet, so it shows a bootstrap form. Copy the
one-time token it points to (`cat .zzz/bootstrap_token` in dev, or
`~/.zzz/bootstrap_token` for the CLI's daemon), paste it in, and pick a
username and password to create your admin account — then you're logged in and
ready.

## Roadmap

- [#7 integrate database](https://github.com/fuzdev/zzz/issues/7)
- persisted workspaces and a VS Code-like layout over projects (a
  `repos.toml` registry, a git repo, or a plain directory)
- a read-only reader for your local git repos — each repo's status shows in
  the projects view today
- publish to npm
- input welcome

## Credits 🐢<sub>🐢</sub><sub><sub>🐢</sub></sub>

Zzz builds on a great deal of software.

- see the deps in [`package.json`](package.json)
- I started using [Claude](https://claude.ai/) in late 2024 after making the initial prototype,
  and in late 2025 I started doing much of the coding with Claude Code, Opus 4.5
  being the first over some threshold for me for this project
  - see the `// @slop` markers on LLM-generated code

## Contributing

[fuz.dev/contributing](https://www.fuz.dev/contributing)

## License 🐦

[0BSD](LICENSE)
