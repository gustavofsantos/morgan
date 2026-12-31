//! One program run to its end, within a time and until the owner stops it.

use std::fs::{self, File};
use std::io::{self, Read as _, Seek as _, SeekFrom};
use std::os::unix::process::CommandExt as _;
use std::path::Path;
use std::process::{self, Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_model::RUN_VAR;

use crate::halt::Halt;

const POLL: Duration = Duration::from_millis(20);
/// What is kept of what a program says.
const OUTPUT_MAX: u64 = 32 * 1024;

pub(crate) struct Running<'a> {
    /// Where its input and output are written, as `<name>.in`, `.out` and `.err`.
    pub files: &'a Path,
    pub name: String,
    pub limit: Duration,
    pub stop: &'a AtomicBool,
}

impl Running<'_> {
    /// Runs `command` with `input` and gives what it wrote.
    pub(crate) fn run(&self, command: &Command, input: &str) -> Result<String, Halt> {
        let program = command.get_program().to_string_lossy().into_owned();
        let mut command = watched(command);
        let file = |extension| self.files.join(format!("{}.{extension}", self.name));
        let said = |error| format!("{}: {error}", self.files.display());
        fs::create_dir_all(self.files).map_err(said)?;
        fs::write(file("in"), input).map_err(said)?;
        // Files, not pipes: a child that outlives it cannot keep the run waiting.
        command
            .stdin(Stdio::from(File::open(file("in")).map_err(said)?))
            .stdout(Stdio::from(File::create(file("out")).map_err(said)?))
            .stderr(Stdio::from(File::create(file("err")).map_err(said)?))
            .process_group(0);
        let child = command
            .spawn()
            .map_err(|error| format!("cannot start {program}: {error}"))?;
        let succeeded = self.wait(child, &program)?;
        let output = said_in(&file("out"));
        if succeeded {
            return Ok(output);
        }
        let errors = said_in(&file("err"));
        let why = if errors.is_empty() { &output } else { &errors };
        Err(Halt::Failed(format!("{program} failed: {why}")))
    }

    fn wait(&self, mut child: Child, program: &str) -> Result<bool, Halt> {
        let began = Instant::now();
        let ended = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Ok(status.success()),
                Ok(None) => {}
                Err(error) => break Err(Halt::Failed(format!("{program}: {error}"))),
            }
            if self.stop.load(Ordering::SeqCst) {
                break Err(Halt::Stopped);
            }
            if began.elapsed() >= self.limit {
                let minutes = self.limit.as_secs() / 60;
                break Err(Halt::Failed(format!(
                    "{program} took more than {minutes} minutes"
                )));
            }
            thread::sleep(POLL);
        };
        end(&mut child);
        ended
    }
}

/// Starts a watcher in the program's group, then becomes the program: were the daemon killed, the
/// watcher ends the group, so no agent goes on with nobody to stop it.
const WATCH: &str = "(while kill -0 \"$0\" 2>/dev/null; do sleep 2; done; kill -KILL 0) \
                     </dev/null >/dev/null 2>&1 & exec \"$@\"";

fn watched(command: &Command) -> Command {
    let mut watched = Command::new("/bin/sh");
    watched
        .args(["-c", WATCH])
        .arg(process::id().to_string())
        .arg(command.get_program())
        .args(command.get_args());
    watched.env(RUN_VAR, "1");
    for (name, value) in command.get_envs() {
        if let Some(value) = value {
            watched.env(name, value);
        }
    }
    if let Some(folder) = command.get_current_dir() {
        watched.current_dir(folder);
    }
    watched
}

/// Ends it with all it started: a step leaves nothing running.
fn end(child: &mut Child) {
    let group = format!("-{}", child.id());
    // Fails when nothing of the group is left, which is what is wanted.
    drop(
        Command::new("kill")
            .args(["-KILL", "--", &group])
            .stderr(Stdio::null())
            .status(),
    );
    drop(child.wait());
}

/// What a file holds, up to what is kept: its start and its end.
fn said_in(path: &Path) -> String {
    let read = || -> io::Result<Vec<u8>> {
        let mut file = File::open(path)?;
        let long = file.metadata()?.len();
        let mut bytes = Vec::new();
        (&mut file).take(OUTPUT_MAX / 2).read_to_end(&mut bytes)?;
        if long > OUTPUT_MAX {
            bytes.extend_from_slice("\n[… cut …]\n".as_bytes());
            file.seek(SeekFrom::Start(long - OUTPUT_MAX / 2))?;
        }
        file.read_to_end(&mut bytes)?;
        Ok(bytes)
    };
    String::from_utf8_lossy(&read().unwrap_or_default())
        .trim()
        .to_owned()
}
