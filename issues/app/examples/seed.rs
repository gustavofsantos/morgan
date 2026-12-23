//! Fills an empty data folder (`MORGAN_ISSUES_HOME`) with the same boards and issues every time,
//! so that screenshots taken before and after a change can be compared. `make screens` uses it.

use std::env;
use std::path::PathBuf;

use morgan_issues_client::{Client, data_dir};
use morgan_issues_model::{
    Auth, BoardPatch, ColumnMark, ColumnPatch, Command, IssueDraft, IssueKey, NewComment, Priority,
    ProjectColor, Reply, Target, Write,
};

#[path = "seed/issues.rs"]
mod issues;

type Outcome<T> = Result<T, Box<dyn std::error::Error>>;

struct Seeder(Client);

impl Seeder {
    fn send(&mut self, command: Command) -> Outcome<Reply> {
        match self.0.send(command)? {
            Reply::Failed(failure) => Err(failure.message.into()),
            reply => Ok(reply),
        }
    }

    fn own(&mut self, write: Write) -> Outcome<Reply> {
        self.send(Command::Write(Auth::Owner, write))
    }

    fn boards(&mut self) -> Outcome<()> {
        self.own(Write::RemoveBoard {
            board: "tasks".into(),
            move_to: None,
        })?;
        for name in ["Delivery", "Discovery"] {
            self.own(Write::CreateBoard {
                name: name.into(),
                patch: BoardPatch::default(),
            })?;
        }
        self.own(Write::AddColumn {
            board: "delivery".into(),
            name: "Review".into(),
            patch: ColumnPatch {
                mark: Some(ColumnMark::Review),
                position: Some(4),
                ..ColumnPatch::default()
            },
        })?;
        for (name, color) in [
            ("Morgan", ProjectColor::Blue),
            ("Morgan skills", ProjectColor::Pink),
            ("Homebrew tap", ProjectColor::Amber),
            ("Personal", ProjectColor::Green),
        ] {
            self.own(Write::CreateProject {
                name: name.into(),
                color,
            })?;
        }
        Ok(())
    }

    /// Files the issues in order, so that the first one is MOR-1.
    fn issues(&mut self) -> Outcome<()> {
        for (at, seed) in issues::ISSUES.iter().enumerate() {
            let key: IssueKey = format!("MOR-{}", at + 1).parse()?;
            self.own(Write::CreateIssue(IssueDraft {
                board: Some("delivery".into()),
                title: seed.title.into(),
                description: seed.description.into(),
                priority: seed.priority,
                project: Some(seed.project.into()),
                parent: None,
            }))?;
            if seed.column != "backlog" {
                self.own(Write::MoveIssue {
                    issue: key,
                    board: None,
                    column: seed.column.into(),
                    comment: None,
                })?;
            }
        }
        Ok(())
    }

    /// Ties the first issue to others and lets an agent ask about it.
    fn conversation(&mut self) -> Outcome<()> {
        let first: IssueKey = "MOR-1".parse()?;
        for (relation, other) in [("depends-on", "MOR-2"), ("related-to", "MOR-3")] {
            self.own(Write::Relate {
                issue: first,
                relation: relation.into(),
                other: other.parse()?,
            })?;
        }
        let asked = self.send(Command::RequestToken {
            name: "rename-fixer".into(),
            target: Target::Issue(first),
        })?;
        let Reply::Token(grant) = asked else {
            return Err("no token".into());
        };
        for (body, answers) in [
            (issues::REPORT, Vec::new()),
            (
                issues::QUESTION,
                vec![
                    "Keep old addresses working".into(),
                    "Let them break".into(),
                ],
            ),
        ] {
            let write = Write::Comment {
                issue: first,
                comment: NewComment {
                    body: body.into(),
                    answers,
                },
            };
            self.send(Command::Write(Auth::Token(grant.token.clone()), write))?;
        }
        self.send(Command::ReleaseToken(grant.token))?;
        Ok(())
    }
}

fn main() -> Outcome<()> {
    let dir = data_dir().ok_or("set MORGAN_ISSUES_HOME")?;
    let program = PathBuf::from(env::var_os("MI").ok_or("set MI to the mi binary")?);
    let mut seeder = Seeder(Client::connect(&dir, &program)?);
    seeder.boards()?;
    seeder.issues()?;
    seeder.conversation()
}
