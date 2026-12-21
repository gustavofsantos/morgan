//! Mailboxes: each agent Morgan runs has one. A message to a mailbox starts one run of the agent's
//! command (`claude -p`, resuming the agent's session); its answer comes back as a message in the
//! same thread. Nothing runs in between: no process waits for messages.

use serde::{Deserialize, Serialize};

use crate::diagram::double_option;
use crate::items::{Author, Millis};

/// An agent Morgan runs, and its mailbox.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: String,
    pub address: String,
    pub name: String,
    /// The mailbox's name, without the `#`: lowercase letters, digits and hyphens.
    pub mailbox: String,
    /// Folders the agent works in; it runs in the first.
    pub repositories: Vec<String>,
    /// The model to ask for; the command's default when absent.
    pub model: Option<String>,
    /// Given once, when the agent's session starts.
    pub instructions: String,
    /// What the agent reads for each new message, a template with `subject`, `messages`, `note`,
    /// `mailbox` and `repos`.
    pub template: String,
    /// The command line a run hands to the person's login shell (`$SHELL -l -i -c`): a template whose
    /// `{% if session %}`, `{% if model %}` and `{% for n in more_repos %}` only choose which flags
    /// appear. Values never go into its text: the shell expands them from `$MORGAN_*` variables.
    pub command: String,
    /// How to read what the command printed.
    #[serde(default)]
    pub output: AgentOutput,
    /// The session the next run resumes; `None` starts a new one.
    pub session: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
}

/// How a run's output is read: the format, and where the answer, the session and a failure are.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AgentOutput {
    pub format: OutputFormat,
    /// The dotted path of the answer in the JSON (`result`, `part.text`); unused for text.
    pub answer: String,
    /// The dotted path of the session id to resume; empty when the command keeps none.
    pub session: String,
    /// The dotted path of a value that, when true, means the run failed; empty for none.
    pub failed: String,
}

impl Default for AgentOutput {
    /// What `claude -p --output-format json` prints.
    fn default() -> Self {
        Self {
            format: OutputFormat::Json,
            answer: "result".into(),
            session: "session_id".into(),
            failed: "is_error".into(),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum OutputFormat {
    /// One JSON object.
    #[default]
    Json,
    /// One JSON object a line; the last line that has the answer counts.
    Lines,
    /// Plain text: all of it is the answer.
    Text,
}

/// A new agent's fields. Missing ones get defaults.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct AgentInit {
    pub name: String,
    pub mailbox: String,
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub repositories: Vec<String>,
    pub model: Option<String>,
    pub instructions: Option<String>,
    pub template: Option<String>,
    pub command: Option<String>,
    pub output: Option<AgentOutput>,
}

/// The fields of an agent to change; absent fields stay.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct AgentPatch {
    pub name: Option<String>,
    pub mailbox: Option<String>,
    pub repositories: Option<Vec<String>>,
    /// Absent keeps the model, `null` goes back to the command's default.
    #[serde(
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub model: Option<Option<String>>,
    pub instructions: Option<String>,
    pub template: Option<String>,
    pub command: Option<String>,
    pub output: Option<AgentOutput>,
    /// Absent keeps the session, `null` forgets it: the next run starts a new one.
    #[serde(
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub session: Option<Option<String>>,
}

/// A conversation in a mailbox.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub address: String,
    /// The agent whose mailbox holds it.
    pub agent_id: String,
    pub subject: String,
    /// The thread it was forwarded from, whose messages go along.
    pub forwarded_from: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    /// When someone marked it done; `None` while it is open.
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub resolved_at: Option<Millis>,
    /// The last message the agent read in a run; what comes after is new to it.
    #[serde(default)]
    pub seen: Option<String>,
    /// The key of what the thread is about outside Morgan, like `jira:SUP-123`: unique in its
    /// mailbox, so a program that writes again with the same key lands in the same thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
}

/// One message in a thread, in plain text drawn as Markdown.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub address: String,
    pub thread_id: String,
    pub agent_id: String,
    pub author: Author,
    pub body: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    /// The id its writer gave it so that sending it again posts nothing: unique in its mailbox.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub once: Option<String>,
}

/// What sending to a mailbox did, for MCP and `morgan send` alike.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sent {
    /// The mailbox, with its `#`.
    pub mailbox: String,
    /// The thread's address.
    pub thread: String,
    /// The message's address: the one posted, or the one already there with the same `once`.
    pub message: String,
    pub key: Option<String>,
    /// A new thread was opened for it.
    pub created: bool,
    /// A message with the same `once` was already there, so nothing was posted.
    pub duplicate: bool,
}

/// A thread as a list shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ThreadSummary {
    pub thread: Thread,
    /// The mailbox's name, without the `#`.
    pub mailbox: String,
    pub last: Message,
    pub count: u32,
    /// Open, and the last word is not the person's, or a request waits for the person.
    pub needs_you: bool,
    /// Approval requests of the thread waiting for the person.
    #[serde(default)]
    pub parked: u32,
}

/// A thread with its messages, oldest first, and the thread it was forwarded from.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ThreadContent {
    pub thread: Thread,
    pub mailbox: String,
    pub messages: Vec<Message>,
    /// The thread it was forwarded from, with its own messages.
    #[cfg_attr(feature = "ts", ts(type = "ThreadContent | null"))]
    pub forwarded: Option<Box<ThreadContent>>,
    /// The thread's approval requests, oldest first.
    #[serde(default)]
    pub requests: Vec<crate::request::ApprovalRequest>,
}

/// What the agent settings' Test button saw: the command run once, in the login shell, with a short
/// prompt, and the shell's PATH and where it found the program.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct CommandTest {
    /// An answer was read where the settings say.
    pub ok: bool,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub millis: Millis,
    /// The shell the command ran in.
    pub shell: String,
    /// How many folders the login shell's PATH has.
    pub path_entries: u32,
    /// The command's first word, and where the login shell finds it.
    pub program: String,
    pub found: Option<String>,
    pub answer: Option<String>,
    pub session: Option<String>,
    /// What went wrong, as a failed run says it in a thread; empty when it worked.
    pub failure: String,
}
