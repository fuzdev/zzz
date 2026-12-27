//! CLI error types.
//!
//! Typed variants grow per handler, carrying enough structure for
//! per-variant exit codes and user-facing hints.

use thiserror::Error;

/// Errors that can occur during CLI operations.
#[derive(Debug, Error)]
pub enum CliError {
    /// I/O operation failed.
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    /// No usable home, so the `~/.zzz` state directory can't be resolved.
    #[error("can't resolve the home directory")]
    Home(#[from] fuz_sys::HomeDirError),
    /// `~/.zzz` does not exist yet — the user hasn't run `zzz init`.
    #[error("zzz is not initialized")]
    NotInitialized,
    /// Required daemon env vars are missing from both the process env and
    /// `~/.zzz/.env`.
    #[error(
        "missing required daemon environment: {vars} (not set in the environment or {env_path})"
    )]
    MissingEnv {
        /// Comma-separated names of the missing variables.
        vars: String,
        /// Path to the daemon env file.
        env_path: String,
    },
    /// A config value is malformed (e.g. a non-numeric `ZZZ_PORT`), or is a
    /// `~` path with no usable home to expand it against.
    #[error("invalid config: {0}")]
    InvalidConfig(String),
    /// `~/.zzz/config.json` can't be read, isn't a JSON object, or holds an
    /// invalid port or opener.
    #[error("invalid {path}: {reason}")]
    ConfigFile {
        /// The config file's path.
        path: String,
        /// What's wrong with it.
        reason: String,
    },
    /// The command line didn't parse (argh's message).
    #[error("{0}")]
    Usage(String),
    /// Neither `ZZZ_STATIC_DIR` nor `~/.zzz/static` names a UI build.
    #[error("no UI build found: {default_dir} does not exist and ZZZ_STATIC_DIR is not set")]
    NoStaticDir {
        /// The default static dir, `~/.zzz/static`.
        default_dir: String,
    },
    /// `ZZZ_STATIC_DIR` is set but is not a directory.
    #[error("ZZZ_STATIC_DIR is not a directory: {path}")]
    StaticDirNotFound {
        /// The resolved `ZZZ_STATIC_DIR` path.
        path: String,
    },
    /// The path given to `zzz open` can't be opened (missing, unreadable,
    /// not UTF-8, or a `~` path with no usable home).
    #[error("can't open {path}: {reason}")]
    BadPath {
        /// The path as resolved (after `~` expansion and cwd join), or as
        /// written when its `~` can't be expanded.
        path: String,
        /// Why — e.g. "no such file or directory".
        reason: String,
    },
    /// The daemon port is already taken by another listener.
    #[error("port {port} is already in use by another process")]
    PortInUse {
        /// The port the daemon would bind.
        port: u16,
        /// Whether the command accepts `--port` (`zzz daemon start` does;
        /// `zzz` / `zzz open` reuse the recorded daemon, so they don't).
        port_flag: bool,
    },
    /// `daemon.json` holds a record this zzz can't identify a process from
    /// (an older or newer zzz's, or corrupt), so zzz won't act on it: a start
    /// won't replace it, a stop won't signal it.
    #[error("refusing to {action}: {description}")]
    ForeignRecord {
        /// What was refused — "start a daemon", "signal the daemon".
        action: &'static str,
        /// The record's description, naming its pid when it has one.
        description: String,
    },
    /// No executable `zzzd` in any of the places the CLI looks.
    #[error(
        "can't find the {} daemon binary (not beside the resolved zzz executable, in ~/.zzz/bin, or on $PATH)",
        crate::daemon_lifecycle::DAEMON_BIN
    )]
    ServerBinNotFound,
    /// `ZZZ_SERVER_BIN` doesn't name an executable file.
    #[error("ZZZ_SERVER_BIN is not an executable file: {path}")]
    ServerBinOverrideInvalid {
        /// The resolved `ZZZ_SERVER_BIN` path.
        path: String,
    },
    /// A configured opener (`opener` in `config.json`, or `ZZZ_OPENER`)
    /// doesn't name an executable file, or is a bare name (no `/`), which is
    /// refused. Never a fallback to the browser.
    #[error("{origin} is not an executable file: {path}")]
    OpenerNotExecutable {
        /// Where the opener was configured — `ZZZ_OPENER`, or `opener` in
        /// the config file (named by path).
        origin: String,
        /// The resolved program path — or the bare name, as written.
        path: String,
    },
    /// The opener couldn't be spawned.
    #[error("failed to run the opener {path}: {reason}")]
    OpenerSpawnFailed {
        /// The resolved program path.
        path: String,
        /// The spawn error.
        reason: String,
    },
    /// A log under `~/.zzz/run` (`daemon.log`, `opener.log`) can't be opened.
    #[error("can't open the log {path}: {reason}")]
    LogFile {
        /// The log's path.
        path: String,
        /// The I/O error.
        reason: String,
    },
    /// A command-line argument isn't valid UTF-8.
    #[error("argument is not valid UTF-8: {arg}")]
    NonUtf8Arg {
        /// The argument, lossily decoded.
        arg: String,
    },
    /// A signal arrived while the daemon was starting; the child was stopped.
    #[error("interrupted by {} while zzzd was starting; stopped it", signal.name())]
    Interrupted {
        /// The signal.
        signal: crate::daemon_lifecycle::CaughtSignal,
    },
    /// `daemon start` found a zzz daemon already running.
    #[error("a zzz daemon is already running (pid {pid}, port {port})")]
    AlreadyRunning {
        /// The running daemon's pid.
        pid: u32,
        /// The running daemon's port.
        port: u16,
    },
    /// The spawned daemon never reported healthy within the timeout.
    #[error("zzzd did not become healthy within {ms}ms (port {port})")]
    ServerNotHealthy {
        /// Port the daemon was expected to listen on.
        port: u16,
        /// Health-wait timeout in milliseconds.
        ms: u64,
    },
    /// The foreground daemon exited before it became healthy. Its stderr is
    /// inherited, so the cause is printed above the error.
    #[error("zzzd exited before becoming healthy ({status})")]
    DaemonExited {
        /// The child's exit status, rendered.
        status: String,
    },
    /// An auto-started (detached) daemon exited or never came up. Its stdio
    /// is captured to a log file (named in the message) rather than the
    /// terminal, so the failure is diagnosable after the CLI exits.
    #[error("daemon failed to start on port {port} ({reason}); see {log_path}")]
    DaemonStartupFailed {
        /// Port the daemon was expected to listen on.
        port: u16,
        /// Why the start failed — the exit status, or a timeout.
        reason: String,
        /// Path to the captured daemon log.
        log_path: String,
    },
    /// A daemon-lifecycle operation failed (spawn, signal, serialize).
    #[error("daemon error: {0}")]
    Daemon(String),
    /// This CPU can't run the TLS provider, so no HTTP client — not even the
    /// plain-`http` `/health` probe — can be built.
    #[error(transparent)]
    UnsupportedCpu(#[from] fuz_sys::tls::UnsupportedCpu),
}

impl CliError {
    /// Process exit code for this error (for `ExitCode::from`).
    #[must_use]
    pub const fn exit_code(&self) -> u8 {
        match self {
            // Config/environment problems use 2 (matches fuz); everything
            // else is a generic 1.
            Self::Home(_)
            | Self::NotInitialized
            | Self::MissingEnv { .. }
            | Self::InvalidConfig(_)
            | Self::NoStaticDir { .. }
            | Self::StaticDirNotFound { .. }
            | Self::ConfigFile { .. }
            | Self::Usage(_)
            | Self::ServerBinNotFound
            | Self::ServerBinOverrideInvalid { .. }
            | Self::OpenerNotExecutable { .. }
            | Self::NonUtf8Arg { .. } => 2,
            // the shell convention: 128 + the signal number
            Self::Interrupted { signal } => signal.exit_code(),
            Self::Io(_)
            | Self::BadPath { .. }
            | Self::PortInUse { .. }
            | Self::ForeignRecord { .. }
            | Self::OpenerSpawnFailed { .. }
            | Self::LogFile { .. }
            | Self::AlreadyRunning { .. }
            | Self::ServerNotHealthy { .. }
            | Self::DaemonExited { .. }
            | Self::DaemonStartupFailed { .. }
            | Self::Daemon(_)
            | Self::UnsupportedCpu(_) => 1,
        }
    }

    /// User-facing hint shown after the error message, when one helps.
    #[must_use]
    pub const fn hint(&self) -> Option<&'static str> {
        match self {
            Self::Home(_) => Some("set $HOME to an absolute path"),
            Self::NotInitialized => Some("run `zzz init` first"),
            Self::MissingEnv { .. } => {
                Some("set them in ~/.zzz/.env (`zzz init` writes a template if it's missing)")
            }
            Self::NoStaticDir { .. } => Some(
                "build the frontend (`gro build`) and copy `build/` to ~/.zzz/static, or set ZZZ_STATIC_DIR in ~/.zzz/.env",
            ),
            Self::StaticDirNotFound { .. } => Some(
                "point ZZZ_STATIC_DIR at a built UI (`gro build` output), or unset it to use ~/.zzz/static",
            ),
            Self::PortInUse {
                port_flag: true, ..
            } => Some(
                "stop the other process, or pick another port (`--port`, ZZZ_PORT in the environment or ~/.zzz/.env, or `zzz_config_port` in ~/.zzz/config.json)",
            ),
            Self::PortInUse {
                port_flag: false, ..
            } => Some(
                "stop the other process, or pick another port (ZZZ_PORT in the environment or ~/.zzz/.env, or `zzz_config_port` in ~/.zzz/config.json)",
            ),
            Self::ForeignRecord { .. } => Some(
                "zzz never signals or replaces a record it can't verify: stop that daemon yourself, then remove ~/.zzz/run/daemon.json",
            ),
            Self::ServerBinNotFound => Some(
                "build it (`cargo build -p zzz_server`) and put `zzzd` beside `zzz` (the real file, not a symlink to it), in ~/.zzz/bin, or on $PATH, or set ZZZ_SERVER_BIN",
            ),
            Self::ServerBinOverrideInvalid { .. } => Some(
                "point ZZZ_SERVER_BIN at a built `zzzd` (a relative path resolves against the directory zzz runs in), or unset it",
            ),
            Self::ConfigFile { .. } => Some(
                "edit or delete ~/.zzz/config.json (without it the port is ZZZ_PORT or 4460, and zzz opens with ZZZ_OPENER or in the browser; `opener` is a program path, or an array of the program and its arguments; `zzz init` writes a fresh one)",
            ),
            Self::OpenerNotExecutable { .. } => Some(
                "name an executable file by path — absolute, `~/…`, or relative (against ~/.zzz from config.json, the directory zzz runs in from ZZZ_OPENER). A bare name is refused, as $PATH is not searched: write `./name` for a file in the directory a relative path resolves against. Or remove the setting to open in the browser",
            ),
            Self::OpenerSpawnFailed { .. } => Some(
                "check the opener is runnable by you (a script needs a `#!` line naming an interpreter that exists)",
            ),
            Self::Usage(_) => Some("`--help` after a command lists its usage"),
            Self::NonUtf8Arg { .. } => {
                Some("zzz takes UTF-8 arguments only (the UI addresses files by UTF-8 path)")
            }
            Self::AlreadyRunning { .. } => Some("stop it first with `zzz daemon stop`"),
            Self::ServerNotHealthy { .. } | Self::DaemonExited { .. } => {
                Some("check the daemon output above and the settings in ~/.zzz/.env")
            }
            Self::DaemonStartupFailed { .. } => {
                Some("the log names the cause (e.g. an unreachable DATABASE_URL in ~/.zzz/.env)")
            }
            Self::Io(_)
            | Self::Interrupted { .. }
            | Self::InvalidConfig(_)
            | Self::BadPath { .. }
            | Self::LogFile { .. }
            | Self::Daemon(_)
            | Self::UnsupportedCpu(_) => None,
        }
    }
}
