//! From arguments to a command of the model.

use morgan_issues_model::{
    Auth, AutomationOp, Command, IssueDraft, IssueKey, IssuePatch, NewComment, Read, Target,
    WorkspaceOp, Write,
};

use crate::args::{
    Area, BoardCommand, DaemonCommand, IssueCommand, ProjectCommand, RelationCommand, Right, Tie,
    TokenCommand,
};
use crate::automation_args::AutomationCommand;
use crate::workspace_args::WorkspaceCommand;

/// The command to send, or what to tell someone whose arguments are not enough.
pub(crate) fn command(area: Area) -> Result<Command, String> {
    Ok(match area {
        Area::Issue(issue) => issue_command(issue),
        Area::Board(BoardCommand::List) => Command::Read(Read::Boards),
        Area::Board(BoardCommand::Show { board }) => Command::Read(Read::Board(board_id(board))),
        Area::Project(ProjectCommand::List) => Command::Read(Read::Projects),
        Area::Workspace(workspace) => workspace_command(workspace),
        Area::Whiteboard(whiteboard) => crate::whiteboard_request::command(whiteboard),
        Area::Automation(automation) => Command::Automation(match automation {
            AutomationCommand::List => AutomationOp::List,
            AutomationCommand::Show { id } => AutomationOp::Show(id),
            AutomationCommand::Check { file } => {
                let text = std::fs::read_to_string(&file)
                    .map_err(|error| format!("cannot read {}: {error}", file.display()))?;
                AutomationOp::Check(text)
            }
            AutomationCommand::Plan { id, issue } => AutomationOp::Plan { id, issue },
            AutomationCommand::Runs { id } => AutomationOp::Runs(id),
        }),
        Area::Relation(RelationCommand::List) => Command::Read(Read::RelationTypes),
        Area::Token(TokenCommand::Request { name, target }) => Command::RequestToken {
            name: name.ok_or("Say who you are: --name \"what you do\"")?,
            target,
        },
        Area::Token(TokenCommand::Release { token }) => Command::ReleaseToken(token),
        Area::Daemon(DaemonCommand::Run | DaemonCommand::Stop) => Command::Stop,
    })
}

fn issue_command(issue: IssueCommand) -> Command {
    match issue {
        IssueCommand::Search { text } => Command::Read(Read::Search(text)),
        // Waiting is reading the issue until the reply is there.
        IssueCommand::Show { key } | IssueCommand::Wait { key, .. } => {
            Command::Read(Read::Issue(key))
        }
        IssueCommand::Create {
            right,
            board,
            parent,
            project,
            title,
            description,
            priority,
        } => write(
            right,
            Write::CreateIssue(IssueDraft {
                board: board.map(board_id),
                title,
                description,
                priority,
                project,
                parent,
            }),
        ),
        IssueCommand::Archive { key, right } => write(right, filed(key, true)),
        IssueCommand::Restore { key, right } => write(right, filed(key, false)),
        IssueCommand::Comment {
            key,
            body,
            answers,
            right,
        } => {
            let comment = NewComment { body, answers };
            write(
                right,
                Write::Comment {
                    issue: key,
                    comment,
                },
            )
        }
        IssueCommand::Edit {
            key,
            title,
            description,
            priority,
            project,
            right,
        } => {
            let patch = IssuePatch {
                title,
                description,
                priority,
                project,
            };
            write(right, Write::EditIssue { issue: key, patch })
        }
        IssueCommand::Relate(tie) => tie_command(tie, false),
        IssueCommand::Unrelate(tie) => tie_command(tie, true),
        IssueCommand::Move {
            key,
            column,
            right,
            board,
            comment,
            answers,
        } => write(
            right,
            Write::MoveIssue {
                issue: key,
                board: board.map(board_id),
                column,
                comment: comment.map(|body| NewComment { body, answers }),
            },
        ),
    }
}

fn workspace_command(workspace: WorkspaceCommand) -> Command {
    let (right, op) = match workspace {
        WorkspaceCommand::List => return Command::Read(Read::Workspaces),
        WorkspaceCommand::Show { name } => {
            return Command::Workspace(Auth::Nothing, WorkspaceOp::Show(name));
        }
        WorkspaceCommand::New {
            issue,
            name,
            project,
            right,
        } => {
            let op = WorkspaceOp::Create {
                project,
                issue: Some(issue),
                name,
            };
            (right, op)
        }
        WorkspaceCommand::Up { name, right } => (right, WorkspaceOp::Start(name)),
        WorkspaceCommand::Down { name, right } => (right, WorkspaceOp::Stop(name)),
        WorkspaceCommand::Remove { name, right } => (right, WorkspaceOp::Remove(name)),
    };
    Command::Workspace(token(right), op)
}

fn tie_command(tie: Tie, undo: bool) -> Command {
    let Tie {
        key: issue,
        relation,
        other,
        right,
    } = tie;
    let change = if undo {
        Write::Unrelate {
            issue,
            relation,
            other,
        }
    } else {
        Write::Relate {
            issue,
            relation,
            other,
        }
    };
    write(right, change)
}

/// Takes `tasks` or `mi://board/tasks`.
fn board_id(text: String) -> String {
    match text.parse() {
        Ok(Target::Board(id)) => id,
        _ => text,
    }
}

/// `mi` never writes as the owner: without a token the write is refused.
pub(crate) fn write(right: Right, write: Write) -> Command {
    Command::Write(token(right), write)
}

fn token(right: Right) -> Auth {
    right.token.map_or(Auth::Nothing, Auth::Token)
}

fn filed(issue: IssueKey, archived: bool) -> Write {
    Write::ArchiveIssue { issue, archived }
}
