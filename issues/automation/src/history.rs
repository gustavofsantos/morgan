//! The runs, one `<id>.json` each in `automations/runs`, next to a folder of what each wrote.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use morgan_issues_model::{AutomationRun, RunState};

use crate::folder::FOLDER;

/// How many of the latest runs are given, and kept.
const LISTED: usize = 50;
const KEPT: usize = 200;

pub(crate) fn folder(dir: &Path) -> PathBuf {
    dir.join(FOLDER).join("runs")
}

pub(crate) fn save(dir: &Path, run: &AutomationRun) -> io::Result<()> {
    let runs = folder(dir);
    fs::create_dir_all(&runs)?;
    let text = serde_json::to_string_pretty(run)?;
    // Whole or not at all: it is read while the run goes on.
    let new = runs.join(format!("{}.new", run.id));
    fs::write(&new, text)?;
    fs::rename(new, runs.join(format!("{}.json", run.id)))
}

/// Removes the runs older than the latest [`KEPT`] that are over, and what their programs wrote.
pub(crate) fn prune(dir: &Path) -> io::Result<()> {
    let mut runs = all(dir)?;
    runs.sort_by(|one, other| (other.started_at, &other.id).cmp(&(one.started_at, &one.id)));
    for run in runs.into_iter().skip(KEPT).filter(|run| run.state.ended()) {
        fs::remove_file(folder(dir).join(format!("{}.json", run.id)))?;
        match fs::remove_dir_all(folder(dir).join(&run.id)) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            Ok(()) | Err(_) => {}
        }
    }
    Ok(())
}

/// One run, when its file is there and understood.
pub(crate) fn get(dir: &Path, id: &str) -> Option<AutomationRun> {
    let text = fs::read(folder(dir).join(format!("{id}.json"))).ok()?;
    serde_json::from_slice(&text).ok()
}

/// The latest runs, newest first: of one automation, or of all. One that is not over is given
/// however old it is, as it can still be answered or stopped. A file not understood is left out.
pub(crate) fn list(dir: &Path, automation: Option<&str>) -> io::Result<Vec<AutomationRun>> {
    let mut runs = all(dir)?;
    runs.retain(|run| automation.is_none_or(|id| run.automation == id));
    runs.sort_by(|one, other| (other.started_at, &other.id).cmp(&(one.started_at, &one.id)));
    let mut place = 0;
    runs.retain(|run| {
        place += 1;
        place <= LISTED || !run.state.ended()
    });
    Ok(runs)
}

fn all(dir: &Path) -> io::Result<Vec<AutomationRun>> {
    let entries = match fs::read_dir(folder(dir)) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut runs = Vec::new();
    for entry in entries {
        let path = entry?.path();
        if path
            .extension()
            .is_some_and(|extension| extension == "json")
            && let Ok(run) = serde_json::from_slice(&fs::read(path)?)
        {
            runs.push(run);
        }
    }
    Ok(runs)
}

/// Marks as failed what a daemon that is gone left running.
pub(crate) fn interrupt(dir: &Path, now: u64) -> io::Result<()> {
    for mut run in all(dir)? {
        if run.state.ended() {
            continue;
        }
        run.state = RunState::Failed;
        "Morgan stopped while it ran".clone_into(&mut run.error);
        run.ended_at = Some(now);
        run.question = None;
        for step in &mut run.steps {
            if !step.state.ended() {
                step.state = RunState::Failed;
            }
        }
        save(dir, &run)?;
    }
    Ok(())
}
