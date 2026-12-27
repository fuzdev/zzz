//! Shared helpers for the crate's unit tests.

use fuz_testing::TestDir;
use std::path::PathBuf;

/// A [`TestDir`] whose path is canonical, as the crate's own code yields
/// paths, so a test can compare the two.
///
/// A test that compares no paths takes a [`TestDir`] itself.
pub struct TempDir {
    /// The directory's canonical path, no trailing `/`.
    pub dir: PathBuf,
    _guard: TestDir,
}

impl TempDir {
    pub fn new() -> Self {
        let guard = TestDir::new("zzz_server_test");
        Self {
            dir: guard.path().canonicalize().unwrap(),
            _guard: guard,
        }
    }

    /// The path of `rel` under the directory.
    pub fn path(&self, rel: &str) -> PathBuf {
        self.dir.join(rel)
    }

    /// [`Self::path`] as a string, a trailing `/` in `rel` kept.
    pub fn key(&self, rel: &str) -> String {
        self.path(rel).to_string_lossy().into_owned()
    }

    /// Write `text` to `rel`, making its directories.
    pub fn write(&self, rel: &str, text: &str) {
        let path = self.path(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
}
