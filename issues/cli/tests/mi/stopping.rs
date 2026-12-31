//! What a run started ends with it: when it is stopped, and when the daemon is killed.

use std::fs;
use std::path::Path;
use std::process::{Child, Command as Program, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_model::{Auth, AutomationOp, Command, IssueKey, Reply};

use crate::automation::an_issue_with_code;
use crate::support::Mi;

fn wait_until(what: &str, done: impl Fn() -> bool) {
    let began = Instant::now();
    while !done() {
        assert!(began.elapsed() < Duration::from_secs(30), "{what}");
        thread::sleep(Duration::from_millis(50));
    }
}

fn start(mi: &Mi, id: &str, yaml: &str, issue: Option<IssueKey>) -> String {
    let folder = mi.dir().join("automations");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join(format!("{id}.yaml")), yaml).unwrap();
    let run = AutomationOp::Run {
        auth: Auth::Owner,
        id: id.to_owned(),
        issue,
    };
    let reply = mi.send(Command::Automation(run));
    assert!(matches!(reply, Reply::Run(_)), "{reply:?}");
    let Reply::Run(run) = reply else {
        return String::new();
    };
    run.id
}

fn alive(pid: &Path) -> bool {
    let pid = fs::read_to_string(pid).unwrap();
    let asked = Program::new("kill")
        .args(["-0", pid.trim()])
        .stderr(Stdio::null())
        .status();
    asked.is_ok_and(|status| status.success())
}

struct Daemon(Child);

impl Drop for Daemon {
    fn drop(&mut self) {
        drop(self.0.kill());
        drop(self.0.wait());
    }
}

#[test]
fn a_killed_daemon_takes_the_programs_of_its_runs_with_it() {
    let mi = Mi::new();
    let daemon = Daemon(mi.command(&["daemon", "run"]).spawn().unwrap());
    let socket = morgan_ipc::socket_path(mi.dir());
    wait_until("the daemon", || socket.exists());
    let pid = mi.dir().join("pid");
    let yaml = format!(
        "name: Long\nwhen: manual\nsteps:\n  - run: \"echo $$ > {}; sleep 60\"\n",
        pid.display()
    );
    start(&mi, "long", &yaml, None);
    wait_until("the command", || {
        fs::read_to_string(&pid).is_ok_and(|text| text.ends_with('\n'))
    });
    assert!(alive(&pid));
    drop(daemon);
    wait_until("the command to end", || !alive(&pid));
}

#[test]
fn stopping_ends_the_making_of_a_workspace() {
    let mi = Mi::new();
    an_issue_with_code(&mi, "touch ../began; sleep 60");

    // The agent that made the issue still holds it, which does not stop the workspace.
    let yaml = "name: Slow\nwhen: manual\nsteps:\n  - run: \"true\"\n";
    let run = start(&mi, "slow", yaml, Some(IssueKey(1)));
    wait_until("the setup", || mi.dir().join("work/web/began").exists());
    let stop = AutomationOp::Stop {
        auth: Auth::Owner,
        run,
    };
    mi.send(Command::Automation(stop));
    wait_until("the run to stop", || {
        mi.ok(&["automation", "runs"]).contains(": stopped")
    });
}
