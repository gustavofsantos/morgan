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
        let extension = path.extension().and_then(|extension| extension.to_str());
        if !matches!(extension, Some("yaml" | "yml")) {
            continue;
        }
        // One named otherwise is listed under its file's name, so that it is not just missing.
        let stem = path.file_stem().and_then(|stem| stem.to_str());
        let id = match stem.filter(|stem| extension == Some("yaml") && is_id(stem)) {
            Some(stem) => Some(stem),
            None => path.file_name().and_then(|name| name.to_str()),
        };
        ids.extend(id.map(str::to_owned));
    }
    ids.sort();
    Ok(ids)
}

pub(crate) fn read(dir: &Path, id: &str) -> io::Result<String> {
    let folder = dir.join(FOLDER);
    // An id is a file's name, never a path to somewhere else.
    if !is_id(id) {
        let misnamed = !id.contains('/') && folder.join(id).is_file();
        return Err(if misnamed {
            io::Error::other("rename it to letters, digits, - and _, ending in .yaml")
        } else {
            io::ErrorKind::NotFound.into()
        });
    }
    let path = folder.join(format!("{id}.yaml"));
    if fs::metadata(&path)?.len() > SIZE_MAX {
        return Err(too_large());
    }
    fs::read_to_string(path)
}

pub(crate) fn save(dir: &Path, id: &str, yaml: &str) -> io::Result<()> {
    if !is_id(id) {
        return Err(io::ErrorKind::NotFound.into());
    }
    // Whole or not at all: a half file would be read as a broken one.
    let folder = dir.join(FOLDER);
    fs::create_dir_all(&folder)?;
    let new = folder.join(format!("{id}.new"));
    fs::write(&new, yaml)?;
    fs::rename(new, folder.join(format!("{id}.yaml")))
}

pub(crate) fn remove(dir: &Path, id: &str) -> io::Result<()> {
    // One named badly is listed under its whole file name.
    let name = if is_id(id) {
        format!("{id}.yaml")
    } else if ids(dir)?.iter().any(|listed| listed == id) {
        id.to_owned()
    } else {
        return Err(io::ErrorKind::NotFound.into());
    };
    fs::remove_file(dir.join(FOLDER).join(name))
}

/// # Errors
/// When the text is longer than a kept automation may be.
pub(crate) fn fits(yaml: &str) -> io::Result<()> {
    if u64::try_from(yaml.len()).unwrap_or(u64::MAX) > SIZE_MAX {
        return Err(too_large());
    }
    Ok(())
}

fn too_large() -> io::Error {
    io::Error::other("the file is too large")
}

fn is_id(id: &str) -> bool {
    let fine = |letter: char| letter.is_ascii_alphanumeric() || letter == '-' || letter == '_';
    !id.is_empty() && id.chars().all(fine)
}
