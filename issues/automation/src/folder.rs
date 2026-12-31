//! Where automations are kept: one `<id>.yaml` each, in a folder of the data folder.

use std::fs;
use std::io;
use std::path::Path;

/// The folder's name inside the data folder.
pub const FOLDER: &str = "automations";

/// A file larger than this is not an automation.
const SIZE_MAX: u64 = 64 * 1024;

/// The ids kept, in order. A folder not yet made holds none.
pub(crate) fn ids(dir: &Path) -> io::Result<Vec<String>> {
    let entries = match fs::read_dir(dir.join(FOLDER)) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut ids = Vec::new();
    for entry in entries {
        let path = entry?.path();
        if path
            .extension()
            .is_some_and(|extension| extension == "yaml")
            && let Some(id) = path.file_stem().and_then(|stem| stem.to_str())
            && is_id(id)
        {
            ids.push(id.to_owned());
        }
    }
    ids.sort();
    Ok(ids)
}

pub(crate) fn read(dir: &Path, id: &str) -> io::Result<String> {
    // An id is a file's name, never a path to somewhere else.
    if !is_id(id) {
        return Err(io::ErrorKind::NotFound.into());
    }
    let path = dir.join(FOLDER).join(format!("{id}.yaml"));
    if fs::metadata(&path)?.len() > SIZE_MAX {
        return Err(io::Error::other("the file is too large"));
    }
    fs::read_to_string(path)
}

fn is_id(id: &str) -> bool {
    let fine = |letter: char| letter.is_ascii_alphanumeric() || letter == '-' || letter == '_';
    !id.is_empty() && id.chars().all(fine)
}
