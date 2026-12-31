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

#[test]
fn two_runs_on_one_issue_both_find_its_workspace_ready() {
    let mi = Mi::new();
    an_issue_with_code(&mi, "sleep 2; touch ready");
    for id in ["one", "two"] {
        let yaml = format!("name: {id}\nwhen: manual\nsteps:\n  - run: test -f ready\n");
        start(&mi, id, &yaml, Some(IssueKey(1)));
    }
    wait_until("both runs", || {
        let runs = mi.ok(&["automation", "runs"]);
        !runs.contains("running")
    });
    let runs = mi.ok(&["automation", "runs"]);
    assert_eq!(runs.matches("MOR-1: done").count(), 2, "{runs}");
}

#[test]
fn a_setup_that_did_not_finish_is_not_worked_in() {
    let mi = Mi::new();
    an_issue_with_code(&mi, "false");
    let yaml = "name: Go\nwhen: manual\nsteps:\n  - run: \"true\"\n";
    for said in ["failed", "did not finish"] {
        start(&mi, "go", yaml, Some(IssueKey(1)));
        wait_until("the run", || {
            !mi.ok(&["automation", "runs"]).contains("running")
        });
        let runs = mi.ok(&["automation", "runs"]);
        assert!(runs.contains(said), "{runs}");
    }
}

#[test]
fn what_a_run_writes_through_mi_starts_no_automation() {
    let mi = Mi::new();
    let token = mi.token("builder", "tasks");
    let folder = mi.dir().join("automations");
    fs::create_dir_all(&folder).unwrap();
    // It files another issue into the column that starts it, as `mi` lets any program do.
    let program = env!("CARGO_BIN_EXE_mi");
    let yaml = format!(
        "name: Loop\nwhen:\n  column: {{ board: tasks, column: backlog }}\nsteps:\n  - run: \"{program} issue create --token {token} --board tasks --title Again\"\n"
    );
    fs::write(folder.join("loop.yaml"), yaml).unwrap();
    let on = AutomationOp::Enable {
        auth: Auth::Owner,
        id: "loop".to_owned(),
        on: true,
    };
    mi.send(Command::Automation(on));
    mi.ok(&["issue", "create", "--token", &token, "--title", "First"]);
    wait_until("the run", || {
        let runs = mi.ok(&["automation", "runs"]);
        runs.contains(": done") && !runs.contains("running")
    });
    thread::sleep(Duration::from_secs(1));
    let runs = mi.ok(&["automation", "runs"]);
    assert_eq!(runs.matches("Loop").count(), 1, "{runs}");
}
