use std::path::Path;
use std::process::Command;

use morgan_issues_client::Client;
use morgan_issues_model::{Auth, IssueKey, NewComment, Reply, Write};
use tempfile::TempDir;

pub(crate) struct Mi(TempDir);

impl Mi {
    pub(crate) fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    pub(crate) fn dir(&self) -> &Path {
        self.0.path()
    }

    /// Runs `mi` and gives whether it succeeded and what it wrote.
    pub(crate) fn run(&self, line: &[&str]) -> (bool, String) {
        let (status, text) = self.exit(line);
        (status == Some(0), text)
    }

    /// Runs `mi` and gives its exit status and what it wrote.
    pub(crate) fn exit(&self, line: &[&str]) -> (Option<i32>, String) {
        let output = self.command(line).output().unwrap();
        let text = [output.stdout, output.stderr].concat();
        (output.status.code(), String::from_utf8(text).unwrap())
    }

    pub(crate) fn command(&self, line: &[&str]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_mi"));
        command.args(line).env("MORGAN_ISSUES_HOME", self.dir());
        command
    }

    /// What the owner says in the window.
    pub(crate) fn owner_says(&self, key: u32, body: &str) {
        let program = Path::new(env!("CARGO_BIN_EXE_mi"));
        let mut client = Client::connect(self.dir(), program).unwrap();
        let comment = NewComment {
            body: body.to_owned(),
            answers: Vec::new(),
        };
        let said = Write::Comment {
            issue: IssueKey(key),
            comment,
        };
        client
            .send(morgan_issues_model::Command::Write(Auth::Owner, said))
            .unwrap();
    }

    /// Sends what only the window does.
    pub(crate) fn send(&self, command: morgan_issues_model::Command) -> Reply {
        let program = Path::new(env!("CARGO_BIN_EXE_mi"));
        let mut client = Client::connect(self.dir(), program).unwrap();
        client.send(command).unwrap()
    }

    pub(crate) fn ok(&self, line: &[&str]) -> String {
        let (ok, text) = self.run(line);
        assert!(ok, "{line:?}: {text}");
        text
    }

    pub(crate) fn refused(&self, line: &[&str]) -> String {
        let (ok, text) = self.run(line);
        assert!(!ok, "{line:?}: {text}");
        text
    }

    pub(crate) fn token(&self, name: &str, target: &str) -> String {
        let text = self.ok(&["token", "request", "--name", name, target]);
        let first = text.lines().next().unwrap();
        first.strip_prefix("token: ").unwrap().to_owned()
    }
}

impl Drop for Mi {
    fn drop(&mut self) {
        self.run(&["daemon", "stop"]);
    }
}
