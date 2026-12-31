//! The tracker as an automation sees it: the rules, reached as any agent reaches them.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use morgan_issues_automation::{Refusal, Tracker};
use morgan_issues_core::Core;
use morgan_issues_model::{
    Auth, BoardView, Command, ErrorCode, IssueDraft, IssueKey, IssueView, NewComment, Priority,
    Read, Reply, Target, WorkspaceOp, Write,
};
use morgan_issues_workspace::Workspaces;

pub(crate) struct Board {
    pub core: Arc<Mutex<Core>>,
    pub workspaces: Arc<Workspaces>,
}

impl Board {
    fn core(&self) -> MutexGuard<'_, Core> {
        self.core.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn read(&self, read: Read) -> Reply {
        self.core().run(Command::Read(read))
    }

    /// A token of the board under the automation's name, for as long as one thing takes.
    fn token(core: &mut Core, by: &str, board: &str) -> Result<String, Refusal> {
        let request = Command::RequestToken {
            name: by.to_owned(),
            target: Target::Board(board.to_owned()),
        };
        let reply = core.run(request);
        if let Reply::Token(grant) = reply {
            Ok(grant.token)
        } else {
            Err(refusal(&reply))
        }
    }

    fn write(&self, by: &str, board: &str, write: Write) -> Result<(), Refusal> {
        // Held from the token to its return, so that steps started together take turns.
        let mut core = self.core();
        let token = Self::token(&mut core, by, board)?;
        let reply = core.run(Command::Write(Auth::Token(token.clone()), write));
        core.run(Command::ReleaseToken(token));
        if let Reply::Done(_) = reply {
            Ok(())
        } else {
            Err(refusal(&reply))
        }
    }

    fn board_of(&self, issue: IssueKey) -> Result<String, Refusal> {
        let view = self.issue(issue).map_err(Refusal::Refused)?;
        Ok(view.board)
    }
}

impl Tracker for Board {
    fn boards(&self) -> Vec<BoardView> {
        let Reply::Boards(listed) = self.read(Read::Boards) else {
            return Vec::new();
        };
        let view = |id| {
            let reply = self.read(Read::Board(id));
            if let Reply::Board(view) = reply {
                Some(view)
            } else {
                None
            }
        };
        listed.into_iter().filter_map(|one| view(one.id)).collect()
    }

    fn issue(&self, key: IssueKey) -> Result<IssueView, String> {
        let reply = self.read(Read::Issue(key));
        if let Reply::Issue(view) = reply {
            Ok(*view)
        } else {
            Err(failure(&reply))
        }
    }

    fn comment(
        &self,
        by: &str,
        issue: IssueKey,
        body: &str,
        answers: &[&str],
    ) -> Result<(), Refusal> {
        let comment = NewComment {
            body: body.to_owned(),
            answers: answers.iter().map(|&answer| answer.to_owned()).collect(),
        };
        let board = self.board_of(issue)?;
        self.write(by, &board, Write::Comment { issue, comment })
    }

    fn move_to(&self, by: &str, issue: IssueKey, column: &str) -> Result<(), Refusal> {
        let board = self.board_of(issue)?;
        let mut columns = self.boards().into_iter();
        let needs_comment = columns.find(|one| one.id == board).is_some_and(|one| {
            let mut columns = one.columns.iter();
            columns.any(|one| one.id == column && one.requires_comment)
        });
        let comment = needs_comment.then(|| NewComment {
            body: format!("Moved by the automation {by}."),
            answers: Vec::new(),
        });
        let write = Write::MoveIssue {
            issue,
            board: None,
            column: column.to_owned(),
            comment,
        };
        self.write(by, &board, write)
    }

    fn file(&self, by: &str, board: &str, title: &str, priority: Priority) -> Result<(), Refusal> {
        let draft = IssueDraft {
            board: Some(board.to_owned()),
            title: title.to_owned(),
            description: String::new(),
            priority,
            project: None,
            parent: None,
        };
        self.write(by, board, Write::CreateIssue(draft))
    }

    fn folder(
        &self,
        issue: IssueKey,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Option<PathBuf>, String> {
        let view = self.issue(issue)?;
        let Reply::Projects(projects) = self.read(Read::Projects) else {
            return Err("the projects cannot be read".to_owned());
        };
        let project = projects
            .into_iter()
            .find(|one| view.project.as_ref() == Some(&one.id));
        if project.is_none_or(|project| project.setup.repos.is_empty()) {
            return Ok(None);
        }
        let Reply::Workspaces(all) = self.read(Read::Workspaces) else {
            return Err("the workspaces cannot be read".to_owned());
        };
        if let Some(found) = all.into_iter().find(|one| one.issue == Some(issue)) {
            return Ok(Some(expanded(&found.path)));
        }
        let create = WorkspaceOp::Create {
            project: None,
            issue: Some(issue),
            name: None,
        };
        // The owner asked for the run: a lease for as long as git and the setup take would keep
        // the automation from writing, and an agent may still hold the issue.
        // Git takes its time: the rules stay free meanwhile.
        let reply = self
            .workspaces
            .run_until(&self.core, &Auth::Owner, &create, cancelled);
        if let Reply::Workspace(report) = reply {
            Ok(Some(expanded(&report.workspace.path)))
        } else {
            Err(failure(&reply))
        }
    }
}

/// A path as the settings keep it, with `~` for the home folder.
fn expanded(path: &str) -> PathBuf {
    let home = std::env::var_os("HOME");
    match (path.strip_prefix("~/"), home) {
        (Some(rest), Some(home)) => PathBuf::from(home).join(rest),
        _ => PathBuf::from(path),
    }
}

fn failure(reply: &Reply) -> String {
    if let Reply::Failed(failure) = reply {
        failure.message.clone()
    } else {
        format!("an unexpected answer: {reply:?}")
    }
}

fn refusal(reply: &Reply) -> Refusal {
    let held = matches!(reply, Reply::Failed(failure) if failure.code == ErrorCode::Held);
    if held {
        Refusal::Held(failure(reply))
    } else {
        Refusal::Refused(failure(reply))
    }
}
