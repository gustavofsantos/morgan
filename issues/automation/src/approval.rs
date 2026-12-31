//! Which automations the owner turned on, and as what. It is kept apart from their files: writing a
//! file turns nothing on, and changing one that is on turns it off.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Holds a copy of each file as it was when turned on.
const FOLDER: &str = "automations-on";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Standing {
    Off,
    On,
    /// Turned on, and the file is no longer what was.
    Changed,
}

fn copy_of(dir: &Path, id: &str) -> PathBuf {
    dir.join(FOLDER).join(format!("{id}.yaml"))
}

pub(crate) fn standing(dir: &Path, id: &str, yaml: &str) -> Standing {
    match fs::read_to_string(copy_of(dir, id)) {
        Ok(approved) if approved == yaml => Standing::On,
        Ok(_) => Standing::Changed,
        Err(_) => Standing::Off,
    }
}

pub(crate) fn turn_on(dir: &Path, id: &str, yaml: &str) -> io::Result<()> {
    fs::create_dir_all(dir.join(FOLDER))?;
    fs::write(copy_of(dir, id), yaml)
}

pub(crate) fn turn_off(dir: &Path, id: &str) -> io::Result<()> {
    match fs::remove_file(copy_of(dir, id)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}
