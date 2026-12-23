//! The files a project adds at the root of its workspaces.

use std::fs;
use std::io;
use std::path::Path;

/// Copies what is in `from` into `to`, keeping what is already there.
pub(crate) fn copy_into(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            if entry.file_name() != ".git" {
                copy_into(&entry.path(), &target)?;
            }
        } else if !target.exists() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Deletes from `to` the copies still equal to their original in `from`. What was changed or added
/// there stays.
pub(crate) fn remove_copies(from: &Path, to: &Path) -> io::Result<()> {
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            if target.is_dir() {
                remove_copies(&entry.path(), &target)?;
                // Only goes when nothing of the person's own is left in it.
                drop(fs::remove_dir(&target));
            }
        } else if fs::read(&target)
            .is_ok_and(|copy| fs::read(entry.path()).is_ok_and(|o| o == copy))
        {
            fs::remove_file(&target)?;
        }
    }
    Ok(())
}
