//! A tracker in memory, with a clock the test moves.

use std::cell::Cell;

use morgan_issues_core::Core;
use morgan_issues_model::{
    Auth, BoardPatch, Command, ErrorCode, IssueDraft, IssueKey, IssueView, NewComment, Read, Reply,
    Target, Write,
};
use morgan_issues_store::SqliteStore;

thread_local! {
    static NOW: Cell<u64> = const { Cell::new(1_000) };
}

fn clock() -> u64 {
    NOW.get()
}

pub(crate) fn wait_minutes(minutes: u64) {
    NOW.set(NOW.get() + minutes * 60_000);
}

pub(crate) struct Tracker(pub Core);

impl Tracker {
    /// With one board, `tasks`.
    pub(crate) fn new() -> Self {
        let store = SqliteStore::in_memory().unwrap();
        let mut tracker = Self(Core::new(Box::new(store), clock));
        tracker.board("Tasks");
        tracker
    }

    pub(crate) fn board(&mut self, name: &str) {
        let create = Write::CreateBoard {
            name: name.to_owned(),
            patch: BoardPatch::default(),
        };
        self.done(Auth::Owner, create);
    }

    pub(crate) fn write(&mut self, auth: Auth, write: Write) -> Reply {
        self.0.run(Command::Write(auth, write))
    }

    pub(crate) fn done(&mut self, auth: Auth, write: Write) -> String {
        let reply = self.write(auth, write);
        let Reply::Done(message) = reply else {
            panic!("not done: {reply:?}")
        };
        message
    }

    pub(crate) fn token(&mut self, name: &str, target: &str) -> Auth {
        let target: Target = target.parse().unwrap();
        let reply = self.0.run(Command::RequestToken {
            name: name.to_owned(),
            target,
        });
        let Reply::Token(grant) = reply else {
            panic!("no token: {reply:?}")
        };
        Auth::Token(grant.token)
    }

    pub(crate) fn file(&mut self, auth: Auth, title: &str) -> IssueKey {
        let message = self.done(auth, issue(title));
        message.split(' ').next().unwrap().parse().unwrap()
    }

    pub(crate) fn show(&mut self, key: IssueKey) -> IssueView {
        let reply = self.0.run(Command::Read(Read::Issue(key)));
        let Reply::Issue(view) = reply else {
            panic!("no issue: {reply:?}")
        };
        *view
    }
}

pub(crate) fn issue(title: &str) -> Write {
    Write::CreateIssue(IssueDraft {
        title: title.to_owned(),
        ..IssueDraft::default()
    })
}

pub(crate) fn moving(issue: IssueKey, column: &str, comment: Option<&str>) -> Write {
    Write::MoveIssue {
        issue,
        board: None,
        column: column.to_owned(),
        comment: comment.map(said),
    }
}

pub(crate) fn refused(reply: &Reply) -> (ErrorCode, &str) {
    let Reply::Failed(failure) = reply else {
        panic!("not refused: {reply:?}")
    };
    (failure.code, &failure.message)
}

/// A comment with no ready replies.
pub(crate) fn said(body: &str) -> NewComment {
    NewComment {
        body: body.to_owned(),
        answers: Vec::new(),
    }
}
