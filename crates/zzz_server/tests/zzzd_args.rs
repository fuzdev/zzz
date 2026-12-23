//! `zzzd`'s command line and start-failure exit codes, against the real
//! binary: `--help` exits `0` with usage on stdout; an unknown or malformed
//! argument exits `2` with usage on stderr before anything runs; `db-status`
//! without a `DATABASE_URL` exits `2`; and a
//! configuration failure (here, no `DATABASE_URL`) exits `2` with the error
//! chain on stderr. None of these touches a database, the app dir, or a port.

use fuz_testing::{ServerArgv, assert_server_argv, refused_server_start};

const ZZZD: &str = env!("CARGO_BIN_EXE_zzzd");

#[test]
fn keeps_its_command_line() {
    assert_server_argv(&ServerArgv {
        bin: ZZZD,
        usage: "Usage: zzzd [--port <port>] [--static-dir <dir>]\n       zzzd db-status\n",
        refused: &[&["serve"], &["--port", "0"], &["--static-dir"]],
    });
}

#[test]
fn db_status_without_a_database_url_exits_two() {
    let stderr = refused_server_start(ZZZD, &["db-status"], &[]);
    assert!(stderr.contains("DATABASE_URL"), "{stderr}");
}

#[test]
fn a_config_error_exits_two() {
    let stderr = refused_server_start(ZZZD, &[], &[]);
    assert!(
        stderr.contains("error: invalid configuration: DATABASE_URL is unset or blank"),
        "{stderr}"
    );
}
