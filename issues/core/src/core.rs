use morgan_issues_model::{Command, IssueKey, Reply, Scope, Target};

use crate::tokens::Leases;
use crate::{CoreError, Store, Tx};

/// Gives the time in milliseconds since 1970.
pub type Clock = fn() -> u64;

pub struct Core {
    pub(crate) store: Box<dyn Store>,
    pub(crate) leases: Leases,
    pub(crate) clock: Clock,
}

impl Core {
    #[must_use]
    pub fn new(store: Box<dyn Store>, clock: Clock) -> Self {
        Self {
            store,
            leases: Leases::default(),
            clock,
        }
    }

    /// Carries out a command. A refusal is a reply too. `Stop` belongs to the daemon.
    pub fn run(&mut self, command: Command) -> Reply {
        let now = (self.clock)();
        self.leases.expire(now);
        let outcome = match command {
            Command::Read(read) => self.read(read),
            Command::Write(auth, write) | Command::RunWrite(auth, write) => {
                self.write(&auth, write, now)
            }
            // Git and scripts are not rules: whoever holds the core runs them, through
            // `workspace_job`.
            Command::Automation(_) => Err(CoreError::Invalid(
                "the daemon answers about automations".to_owned(),
            )),
            Command::Workspace(..) => Err(CoreError::Invalid(
                "workspaces are handled by the daemon".to_owned(),
            )),
            Command::RequestToken { name, target } => self.request_token(&name, target, now),
            Command::ReleaseToken(token) => {
                self.leases.release(&token);
                Ok(Reply::Done("Returned.".to_owned()))
            }
            Command::Stop => Ok(Reply::Done("Stopped.".to_owned())),
        };
        outcome.unwrap_or_else(|error| Reply::Failed(error.failure()))
    }

    fn request_token(&mut self, name: &str, target: Target, now: u64) -> Result<Reply, CoreError> {
        let name = crate::text::required("the name", name, crate::text::NAME_MAX)?;
        if name.eq_ignore_ascii_case("owner") {
            return Err(CoreError::Denied(
                "`owner` is the person's name. Pick another.".to_owned(),
            ));
        }
        let tx = self.store.begin()?;
        let (scope, issue) = resolve(tx.as_ref(), target)?;
        drop(tx);
        self.leases
            .request(name, scope, issue, now)
            .map(Reply::Token)
    }
}

/// What a token is for, and the issue it starts holding.
fn resolve(tx: &dyn Tx, target: Target) -> Result<(Scope, Option<IssueKey>), CoreError> {
    Ok(match target {
        Target::Issue(key) => {
            let issue = tx.issue(key)?.ok_or(CoreError::NoIssue(key))?;
            (Scope::Board(issue.board), Some(key))
        }
        Target::Board(id) => (Scope::Board(crate::boards::find(tx, &id)?.id), None),
        Target::Whiteboard(id) => (
            Scope::Whiteboard(crate::whiteboards::find(tx, &id)?.id),
            None,
        ),
    })
}
