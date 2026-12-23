//! `testing_zzzd`'s command line, against the real binary: `zzzd`'s, refused
//! before the app dir or the daemon token is touched.

use fuz_testing::{ServerArgv, assert_server_argv};

#[test]
fn keeps_its_command_line() {
    assert_server_argv(&ServerArgv {
        bin: env!("CARGO_BIN_EXE_testing_zzzd"),
        usage: "Usage: testing_zzzd [--port <port>] [--static-dir <dir>]\n       testing_zzzd db-status\n",
        refused: &[&["serve"], &["--port", "0"], &["--static-dir"]],
    });
}
