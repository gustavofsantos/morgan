//! What travels on the daemon's socket: one JSON object per line.
//!
//! A connection starts with [`Hello`] from the client and [`Welcome`] from the daemon. An `app`
//! connection then carries [`Request`]s one way and [`ServerMessage`]s the other; an `mcp`
//! connection carries the MCP protocol itself.

use serde::{Deserialize, Serialize};

use crate::diagram::double_option;
use crate::diagram::{Arrow, DiagramOp, DiagramPatch, EdgePatch, MemberInit, NotationChange};
use crate::items::{
    Assignee, Board, BoardContent, Change, Layout, Millis, Note, NoteColor, Priority,
    StatusCategory, Task, Work,
};
use crate::mail::{AgentInit, AgentPatch};
use crate::project::{ProjectInit, ProjectPatch};
use crate::request::RequestState;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ClientKind {
    /// The app (or any client of the command protocol).
    App,
    /// An MCP client through `morgan mcp`.
    Mcp,
}

/// The first line a client sends.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hello {
    pub protocol: u32,
    /// The client's build of Morgan, to tell an old daemon from a new one.
    pub version: String,
    pub client: ClientKind,
}

/// The daemon's answer to [`Hello`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "welcome", rename_all = "lowercase")]
pub enum Welcome {
    /// Go ahead.
    Ok { version: String },
    /// The client is newer: the daemon shuts down once idle work ends; spawn the new one.
    Outdated { version: String },
    /// The client is older than the daemon.
    Refused { message: String },
}

/// A new note's fields. Missing ones get defaults (yellow, or blue for an agent; 260 × 64, top of the stack).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct NoteInit {
    pub text: String,
    pub color: Option<NoteColor>,
    pub x: f64,
    pub y: f64,
    pub w: Option<f64>,
    pub h: Option<f64>,
}

/// The fields of a note to change; absent fields stay.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct NotePatch {
    pub text: Option<String>,
    pub color: Option<NoteColor>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub w: Option<f64>,
    pub h: Option<f64>,
    pub z: Option<f64>,
    /// A member's type, an id of its diagram's notation.
    pub node_type: Option<String>,
    /// A member's own colour: absent keeps it, `null` clears it. Absent stays absent when the patch is
    /// sent on (the app's shell forwards it to the daemon), or every patch would read as clearing it.
    #[serde(
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub own_color: Option<Option<NoteColor>>,
}

/// A new task's fields. Missing ones get defaults: the board's first backlog status, no priority,
/// nobody.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct TaskInit {
    pub title: String,
    pub description: Option<String>,
    /// The id of its status.
    pub status: Option<String>,
    pub priority: Option<Priority>,
    pub assignee: Option<Assignee>,
}

/// The fields of a task to change; absent fields stay.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct TaskPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub priority: Option<Priority>,
    /// Absent keeps it, `null` leaves the task with nobody. Giving the task to an agent sends it to
    /// the agent's mailbox, which starts a run.
    #[serde(
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub assignee: Option<Option<Assignee>>,
}

/// What the app asks of the daemon. Every write returns a [`Written`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(tag = "cmd", content = "args", rename_all = "camelCase")]
pub enum Command {
    /// → `Vec<Board>`, most recently opened or created first, without archived boards.
    ListBoards,
    /// → `Written<Board>`.
    CreateBoard { title: String, layout: Layout },
    /// → `Written<Board>`.
    RenameBoard { board: String, title: String },
    /// → `Written<Board>`. Undo of its change restores it.
    ArchiveBoard { board: String },
    /// → `BoardContent`; records the opening for Início and ⌘K.
    OpenBoard { board: String },
    /// → `Item`.
    Read { uri: String },
    /// → `Written<Note>`.
    CreateNote { board: String, note: NoteInit },
    /// → `Written<Note>`.
    UpdateNote { note: String, patch: NotePatch },
    /// → `Written<Line>`.
    CreateLine {
        board: String,
        from: String,
        to: String,
    },
    /// → `Written<Task>`: a new task at the top of its status.
    CreateTask { board: String, task: TaskInit },
    /// → `Written<Task>`.
    UpdateTask { task: String, patch: TaskPatch },
    /// → `Written<Task>`: moves a task to `status`, at `index` among that status's other tasks (0 is
    /// the top, the default).
    MoveTask {
        task: String,
        status: String,
        #[serde(default)]
        index: Option<u32>,
    },
    /// → `Written<Task>`: a new task on the taskboard `board` from a whiteboard note: its first line
    /// is the title, the rest the description. The note stays where it is.
    CreateTaskFromNote { note: String, board: String },
    /// → `Written<Board>`: a new status of `category` named `name`, at `index` among that
    /// category's statuses (the end when absent).
    AddStatus {
        board: String,
        name: String,
        category: StatusCategory,
        #[serde(default)]
        index: Option<u32>,
    },
    /// → `Written<Board>`: renames a status.
    RenameStatus {
        board: String,
        status: String,
        name: String,
    },
    /// → `Written<Board>`: puts a status at `index` among the statuses of its category.
    MoveStatus {
        board: String,
        status: String,
        index: u32,
    },
    /// → `Written<Board>`: removes a status, in one change with its tasks, which go to the bottom of
    /// `to` (the first backlog status when absent). A category keeps at least one status.
    RemoveStatus {
        board: String,
        status: String,
        #[serde(default)]
        to: Option<String>,
    },
    /// → `Written<Board>`: what the keys of a taskboard's tasks start with, 1 to 5 letters or digits.
    SetPrefix { board: String, prefix: String },
    /// → `Written<Item>`: archives a board, a note, a task, a line or a diagram. Archiving a diagram takes its
    /// members out as loose notes and its typed connections out as common lines; nothing is deleted.
    /// An addendum goes through `RemoveAddendum`, a comment through `RemoveComment`.
    Archive { uri: String },
    /// → `Written<Diagram>`: a frame on a whiteboard, with the notation of `template`
    /// (`arquitetura`, `fluxo` or `vazio`).
    CreateDiagram {
        board: String,
        title: String,
        purpose: String,
        template: String,
        x: f64,
        y: f64,
    },
    /// → `Written<Diagram>`: moves or renames a diagram.
    UpdateDiagram {
        diagram: String,
        patch: DiagramPatch,
    },
    /// → `Written<Diagram>`: the person changes a type of its notation; renaming keeps ids.
    EditNotation {
        diagram: String,
        change: NotationChange,
    },
    /// → `Written<Note>`: a loose note joins the diagram as a member of `node_type`.
    EnterDiagram {
        note: String,
        diagram: String,
        node_type: String,
    },
    /// → `Written<Note>`: a member leaves the diagram and becomes a loose note; its typed
    /// connections become common lines.
    LeaveDiagram { note: String },
    /// → `Written<Note>`: a new member.
    CreateMember { diagram: String, member: MemberInit },
    /// → `Written<Line>`: a typed connection between two members of `diagram`.
    CreateEdge {
        diagram: String,
        from: String,
        to: String,
        edge_type: String,
        #[serde(default)]
        arrow: Option<Arrow>,
        #[serde(default)]
        label: Option<String>,
    },
    /// → `Written<Line>`: changes a typed connection.
    UpdateEdge { edge: String, patch: EdgePatch },
    /// → `Written<Applied>`: an agent's batch, all or nothing, as one change. `revision` is the one
    /// the batch was read at.
    DiagramApply {
        diagram: String,
        #[cfg_attr(feature = "ts", ts(type = "number"))]
        revision: i64,
        batch: Vec<DiagramOp>,
    },
    /// → `Vec<String>`: the addresses of the items the given changes wrote that someone wrote since.
    ChangeConflicts { changes: Vec<String> },
    /// → `Written<Addendum>`: adds a dated addendum to a note. The note's text stays as it is.
    AddAddendum { note: String, text: String },
    /// → `Written<Addendum>`: archives an addendum. Undo of its change brings it back.
    RemoveAddendum { addendum: String },
    /// → `Written<Comment>`: a comment on a task, in Markdown. It wakes nobody.
    AddComment { task: String, body: String },
    /// → `Written<Comment>`: rewrites a comment; only its author does.
    UpdateComment { comment: String, body: String },
    /// → `Written<Comment>`: archives a comment; the person removes any, an agent only its own.
    RemoveComment { comment: String },
    /// → `Written<Revert>`: takes a change back.
    Undo { change: String },
    /// → `Written<Revert>`: takes several changes back, newest first, as one change. The changes
    /// are given oldest first, as their events arrived.
    Revert { changes: Vec<String> },
    /// → `Vec<Work>`: the agents' works in progress, oldest first.
    ListWorks,
    /// → `SearchResults`: boards and notes whose text has every word of `query`, ignoring case and
    /// accents. Notes of `board` come first.
    Search {
        query: String,
        #[serde(default)]
        board: Option<String>,
    },
    /// → `Vec<BoardContent>`: the boards of Início, in its order, with their notes and lines, to draw
    /// the thumbnails. Opens nothing.
    Previews,
    /// → `Vec<RecentNote>`: the live notes and cards the person wrote last, newest first, for ⌘K.
    Recents,
    /// → `Settings`: where the data is, and the agents that have written in it.
    Settings,
    /// → `Export`: every board that is not archived, with its notes and lines, to keep as a file.
    Export,
    /// → `Vec<Agent>`: the live agents, by name.
    ListAgents,
    /// → `Written<Agent>`.
    CreateAgent { agent: AgentInit },
    /// → `Written<Agent>`.
    UpdateAgent { agent: String, patch: AgentPatch },
    /// → `Written<Agent>`: archives an agent; its threads stay readable. Undo brings it back.
    RemoveAgent { agent: String },
    /// → `CommandTest`: runs the command of an agent's settings, saved or not, once, with a short prompt
    /// and no session. Only the daemon runs it; nothing is written.
    TestAgent { agent: AgentInit },
    /// → `Vec<ThreadSummary>`: the threads of `agent`'s mailbox, or of every mailbox when absent,
    /// latest message first.
    ListThreads {
        #[serde(default)]
        agent: Option<String>,
    },
    /// → `ThreadContent`.
    OpenThread { thread: String },
    /// → `Written<Message>`: a message to `agent`'s mailbox (its id or its name), in `thread` or in a
    /// new thread called `subject`. Unless the agent wrote it, it starts a run of the agent.
    PostMessage {
        agent: String,
        #[serde(default)]
        thread: Option<String>,
        #[serde(default)]
        subject: Option<String>,
        body: String,
    },
    /// → `Written<Thread>`: a new thread in `agent`'s mailbox that carries `thread` along, with the
    /// person's note as its first message. It starts a run of the agent.
    ForwardThread {
        thread: String,
        agent: String,
        note: String,
    },
    /// → `Written<Thread>`: marks a thread done, or open again.
    ResolveThread { thread: String, resolved: bool },
    /// → `Written<ApprovalRequest>`: parks the exact payload of a write outside Morgan in `thread`,
    /// for the person to approve. `ttl`, in milliseconds, defaults to 24 hours.
    ParkRequest {
        thread: String,
        kind: String,
        target: String,
        #[serde(default)]
        summary: Option<String>,
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        payload: serde_json::Value,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(type = "number | null"))]
        ttl: Option<Millis>,
    },
    /// → `Written<ApprovalRequest>`: the person approves the request whose payload has `hash`, or
    /// rejects it, with an optional note that goes to the thread.
    DecideRequest {
        request: String,
        approve: bool,
        hash: String,
        #[serde(default)]
        note: Option<String>,
    },
    /// → `Vec<ApprovalRequest>`: the requests, oldest first, of one `state`, of a `kind` (`jira.*`
    /// ends in a wildcard) or of one `thread`.
    ListRequests {
        #[serde(default)]
        state: Option<RequestState>,
        #[serde(default)]
        kind: Option<String>,
        #[serde(default)]
        thread: Option<String>,
    },
    /// → `Vec<Project>`: the live projects, by name.
    ListProjects,
    /// → `Written<Project>`.
    CreateProject { project: ProjectInit },
    /// → `Written<Project>`: renames it, or changes what is linked to it.
    UpdateProject {
        project: String,
        patch: ProjectPatch,
    },
    /// → `Written<Project>`: archives a project; what was linked to it stays. Undo brings it back.
    ArchiveProject { project: String },
}

/// A write token, given to an agent for one board. It passes `token` on every write. The token holds
/// notes: those it named when asked, created or wrote; no other agent writes them while it is active.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteToken {
    pub token: String,
    /// The board's address.
    pub board: String,
    /// The work's id, which the changes made with the token carry.
    pub work: String,
    /// The addresses of the notes the token holds so far.
    pub notes: Vec<String>,
    /// When the token ends if unused; each write renews it.
    pub expires_at: crate::Millis,
}

/// What Configurações shows.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Settings {
    /// The database file, when the store is a file.
    pub database: Option<String>,
    /// Every agent that has written, the most recent first.
    pub agents: Vec<AgentSeen>,
}

/// An agent, as its changes show it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AgentSeen {
    pub name: String,
    pub changes: u32,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub last_at: Millis,
}

/// The format of an export file.
pub const EXPORT_FORMAT: &str = "morgan";
/// Its version; it grows when the file changes shape.
pub const EXPORT_VERSION: u32 = 3;

/// An export: the boards as they are now, without history. Import reads it back (in a later version).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Export {
    pub format: String,
    pub version: u32,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub exported_at: Millis,
    pub boards: Vec<BoardContent>,
}

/// What a search found, best first.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SearchResults {
    pub boards: Vec<Board>,
    pub notes: Vec<NoteHit>,
    #[serde(default)]
    pub tasks: Vec<TaskHit>,
}

/// A task a search found, with the title of its board.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct TaskHit {
    pub task: Task,
    pub board_title: String,
}

/// A note a search found, with the title of its board.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct NoteHit {
    pub note: Note,
    pub board_title: String,
}

/// A note the person wrote, and when they last did.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RecentNote {
    pub note: Note,
    pub board_title: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub touched_at: Millis,
}

/// The result of a write: the item and the change it belongs to.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Written<T> {
    pub value: T,
    pub change: Change,
}

/// What an Undo did: the boards it touched and the fields someone wrote since, which it kept.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Revert {
    pub boards: Vec<String>,
    pub skipped: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Request {
    pub id: u64,
    #[serde(flatten)]
    pub command: Command,
}

/// Why a request failed. `code` is stable; `message` is for people.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ErrorBody {
    pub code: ErrorCode,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    NotFound,
    Invalid,
    Internal,
    Unavailable,
    /// Another agent's write token holds the note or task, or shares the board being changed.
    Locked,
    /// An agent tried to remove an addendum that someone else added.
    NotAuthor,
}

/// Every change, as it happens, with a sequence number that only grows.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Event {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub seq: i64,
    pub change: Change,
    /// The boards the change touched, so a client refreshes only those.
    pub boards: Vec<String>,
    /// The ids of the notes the change wrote, so the app can mark what an agent is editing.
    #[serde(default)]
    pub notes: Vec<String>,
    /// The ids of the lines the change wrote.
    #[serde(default)]
    pub lines: Vec<String>,
    /// The ids of the tasks the change wrote.
    #[serde(default)]
    pub tasks: Vec<String>,
    /// The ids of the addenda the change wrote, so the app can mark the ones an agent added.
    #[serde(default)]
    pub addenda: Vec<String>,
    /// The agents whose mailbox or settings the change wrote.
    #[serde(default)]
    pub mailboxes: Vec<String>,
    /// The projects the change wrote.
    #[serde(default)]
    pub projects: Vec<String>,
}

/// A line from the daemon on an `app` connection.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ServerMessage {
    Reply {
        id: u64,
        #[serde(flatten)]
        outcome: Outcome,
    },
    Event {
        event: Box<Event>,
    },
    /// An agent's work started or ended.
    Work {
        work: Work,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Ok(serde_json::Value),
    Error(ErrorBody),
}
