//! `zzz_server`'s integration tests, one binary: each file beside this one is a
//! module of it, declared here (`cargo xtask check-release` refuses one that
//! isn't). A binary a file would link the spine and pglet once each. One file's
//! tests run by its module: `cargo test -p zzz_server --test suite boot_allowed_origins::`.

mod boot_allowed_origins;
mod common;
mod db;
mod request_reads_census;
mod schema_description;
mod zzzd_args;
mod zzzd_testing_actions;
