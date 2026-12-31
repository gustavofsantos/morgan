//! The arguments. The doc comments are the `--help` agents read: keep them saying how to act.

use clap::{Args, Parser, Subcommand};
use morgan_issues_model::{CommentId, IssueKey, Priority, Target};

use crate::timeout::Timeout;
use crate::whiteboard_args::WhiteboardCommand;
use crate::workspace_args::WorkspaceCommand;

/// Issues and boards from the command line.
///
/// Reading needs no token. To write: `mi token request`, pass `--token` on each write, then
/// `mi token release`. To get the owner's reply to a question, `mi issue wait`. See what each board and column is for with `mi board list` and
/// `mi board show <board>`.
#[derive(Debug, Parser)]
#[command(name = "mi", version)]
pub struct Cli {
    /// Answer in JSON.
    #[arg(long, global = true)]
    pub json: bool,
    #[command(subcommand)]
    pub area: Area,
}

#[derive(Debug, Subcommand)]
pub enum Area {
    /// Search, show, create, comment and move issues.
    #[command(subcommand)]
    Issue(IssueCommand),
    /// Boards: what each is for, its columns, their rules and cards.
    #[command(subcommand)]
    Board(BoardCommand),
    /// The words that tie two issues.
    #[command(subcommand)]
    Relation(RelationCommand),
    /// What issues are about.
    #[command(subcommand)]
    Project(ProjectCommand),
    /// Folders with the project's repositories, one per piece of work.
    #[command(subcommand)]
    Workspace(WorkspaceCommand),
    /// Text, boxes, notes and the arrows between boxes.
    #[command(subcommand)]
    Whiteboard(WhiteboardCommand),
    /// What runs by itself, or when asked: YAML files in the data folder.
    #[command(subcommand)]
    Automation(AutomationCommand),
    /// The right to write.
    #[command(subcommand)]
    Token(TokenCommand),
    /// The process that keeps the data. It starts by itself.
    #[command(subcommand)]
    Daemon(DaemonCommand),
}

#[derive(Debug, Subcommand)]
pub enum AutomationCommand {
    /// Every automation: what starts it, and whether it is ready.
    List,
    /// Its file, and what keeps it from running.
    Show { id: String },
    /// Say what is wrong with a file, kept among the others or not.
    Check { file: std::path::PathBuf },
    /// What running it would do. Nothing is changed and no agent is called.
    Plan {
        id: String,
        /// The issue it would act on.
        #[arg(long)]
        issue: Option<IssueKey>,
    },
    /// The runs, newest first, with what each step answered. Only the owner starts one.
    Runs { id: Option<String> },
}

#[derive(Debug, Args)]
pub struct Right {
    /// The token from `mi token request`.
    #[arg(long)]
    pub token: Option<String>,
}

#[derive(Debug, Subcommand)]
pub enum IssueCommand {
    /// Find issues by words in the title, description or comments.
    Search { text: String },
    /// An issue with its comments and history.
    Show { key: IssueKey },
    /// Take an issue off its board and the lists, keeping it.
    Archive {
        key: IssueKey,
        #[command(flatten)]
        right: Right,
    },
    /// Bring an archived issue back.
    Restore {
        key: IssueKey,
        #[command(flatten)]
        right: Right,
    },
    /// File an issue in the board's column for new issues.
    Create {
        #[command(flatten)]
        right: Right,
        /// Needed when there is more than one board.
        #[arg(long)]
        board: Option<String>,
        /// The issue this one is a subtask of.
        #[arg(long)]
        parent: Option<IssueKey>,
        /// A project's id, from `mi project list`.
        #[arg(long)]
        project: Option<String>,
        #[arg(long)]
        title: String,
        /// Markdown.
        #[arg(long, default_value = "")]
        description: String,
        /// urgent, high, medium, low or none.
        #[arg(long, default_value = "none")]
        priority: Priority,
    },
    /// Wait until the owner comments on an issue.
    ///
    /// A button and a typed comment both count. Comments by agents do not. Nothing moves the
    /// issue, and no token is needed. Exits with 2 when the time is up.
    Wait {
        key: IssueKey,
        /// Also return a reply sent before the wait began: the one after this comment (c14).
        #[arg(long)]
        after: Option<CommentId>,
        /// Stop waiting after this long: 30s, 10m, 2h.
        #[arg(long)]
        timeout: Option<Timeout>,
    },
    /// Say something on an issue, in Markdown.
    Comment {
        key: IssueKey,
        body: String,
        /// A ready reply the owner can pick with a click. Repeat it for each one, at most 5.
        #[arg(long = "answer", value_name = "ANSWER")]
        answers: Vec<String>,
        #[command(flatten)]
        right: Right,
    },
    /// Change the text, priority or project of an issue.
    Edit {
        key: IssueKey,
        #[arg(long)]
        title: Option<String>,
        /// Markdown. It replaces the whole description.
        #[arg(long)]
        description: Option<String>,
        /// urgent, high, medium, low or none.
        #[arg(long)]
        priority: Option<Priority>,
        /// A project's id, or "" for none.
        #[arg(long)]
        project: Option<String>,
        #[command(flatten)]
        right: Right,
    },
    /// Tie two issues: `mi issue relate MOR-2 depends-on MOR-1`. Words: `mi relation list`.
    Relate(Tie),
    /// Undo a tie, as `mi issue show` names it.
    Unrelate(Tie),
    /// Move an issue to another column. Read the column's rules first.
    Move {
        key: IssueKey,
        /// The column's id, as `mi board show` gives it.
        column: String,
        #[command(flatten)]
        right: Right,
        /// Another board to take it to; the column is one of that board's.
        #[arg(long)]
        board: Option<String>,
        /// Why. Some columns require it.
        #[arg(long)]
        comment: Option<String>,
        /// A ready reply to a question in --comment. Repeat it for each one, at most 5.
        #[arg(long = "answer", value_name = "ANSWER", requires = "comment")]
        answers: Vec<String>,
    },
}

#[derive(Debug, Args)]
pub struct Tie {
    pub key: IssueKey,
    pub relation: String,
    pub other: IssueKey,
    #[command(flatten)]
    pub right: Right,
}

#[derive(Debug, Subcommand)]
pub enum ProjectCommand {
    /// Every project and its id. Only the owner adds or removes them.
    List,
}

#[derive(Debug, Subcommand)]
pub enum RelationCommand {
    /// Every word `mi issue relate` takes. Only the owner adds or removes types.
    List,
}

#[derive(Debug, Subcommand)]
pub enum BoardCommand {
    /// Every board: its purpose and when to create an issue there.
    List,
    /// A board's columns in the order work flows, with their rules and cards.
    Show { board: String },
}

#[derive(Debug, Subcommand)]
pub enum TokenCommand {
    /// Ask to write on a board, or on one issue, which nobody else writes meanwhile.
    Request {
        /// Who you are, as what you do: "arrow-fixer". It signs what you write.
        #[arg(long)]
        name: Option<String>,
        /// An issue (MOR-27) or a board (tasks), or their mi:// address. A whiteboard is asked for
        /// by its address, `mi://whiteboard/<id>`.
        target: Target,
    },
    /// Give the token back when done.
    Release { token: String },
}

#[derive(Debug, Subcommand)]
pub enum DaemonCommand {
    /// Serve in the foreground.
    Run,
    /// Stop the running daemon. Tokens end with it.
    Stop,
}
