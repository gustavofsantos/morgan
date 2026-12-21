//! The command a run hands to the person's login shell, the `MORGAN_*` variables it reads, and how
//! its output is read. The command is the agent's own: Claude Code, Cursor CLI, opencode or any CLI
//! that takes a prompt and prints an answer. Its template only chooses flags; the values (the
//! message, which anyone may have written) reach it as variables, so no text ever becomes a command.

use morgan_protocol::{Agent, AgentOutput, OutputFormat, Thread};
use serde_json::Value;

use crate::{CoreError, Reply};

/// One run's values.
pub(crate) struct Call<'a> {
    pub agent: &'a Agent,
    /// The thread the run answers; none for the settings' Test.
    pub thread: Option<&'a Thread>,
    /// The new messages, through the agent's template.
    pub prompt: String,
    /// The agent's instructions, rendered.
    pub instructions: String,
}

impl Call<'_> {
    /// The agent's command, rendered and on one line.
    pub fn command(&self) -> Result<String, CoreError> {
        render(self.agent, self.agent.session.is_some())
    }

    /// The variables the command's shell expands.
    pub fn env(&self) -> Vec<(String, String)> {
        let agent = self.agent;
        let session = agent.session.clone().unwrap_or_default();
        let full = if agent.session.is_some() || self.instructions.trim().is_empty() {
            self.prompt.clone()
        } else {
            format!("{}\n\n{}", self.instructions, self.prompt)
        };
        let mut env = vec![
            ("MORGAN_PROMPT", self.prompt.clone()),
            ("MORGAN_PROMPT_FULL", full),
            ("MORGAN_INSTRUCTIONS", self.instructions.clone()),
            ("MORGAN_SESSION", session),
            ("MORGAN_MODEL", agent.model.clone().unwrap_or_default()),
            (
                "MORGAN_THREAD",
                self.thread.map(|t| t.address.clone()).unwrap_or_default(),
            ),
            (
                "MORGAN_KEY",
                self.thread.and_then(|t| t.key.clone()).unwrap_or_default(),
            ),
            ("MORGAN_MAILBOX", agent.mailbox.clone()),
            ("MORGAN_AGENT", agent.name.clone()),
            ("MORGAN_REPOS", agent.repositories.join(":")),
        ];
        let repos = agent.repositories.iter().enumerate();
        let mut env: Vec<(String, String)> = env
            .drain(..)
            .map(|(name, value)| (name.to_owned(), value))
            .collect();
        env.extend(repos.map(|(at, repo)| (format!("MORGAN_REPO_{}", at + 1), repo.clone())));
        env
    }
}

/// Refuses a command that is empty or whose template does not render.
pub(crate) fn check(agent: &Agent) -> Result<(), CoreError> {
    let command = render(agent, false)?;
    if command.is_empty() {
        return Err(CoreError::invalid("O comando do agente está vazio"));
    }
    render(agent, true).map(drop)
}

/// The command with its `{% if %}` blocks decided by which values exist, never by the values:
/// `session`, `model`, `key`, and `more_repos` (the numbers of the repositories after the first).
fn render(agent: &Agent, session: bool) -> Result<String, CoreError> {
    let env = minijinja::Environment::new();
    let more: Vec<usize> = (2..=agent.repositories.len()).collect();
    let context = minijinja::context! {
        session => session,
        model => agent.model.is_some(),
        more_repos => more,
    };
    let rendered = env
        .render_str(&agent.command, context)
        .map_err(|error| CoreError::invalid(format!("O comando do agente tem um erro: {error}")))?;
    Ok(rendered.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// Reads what the command printed. `failed` is `None` when the command ended well, or how it ended
/// otherwise ("exit code 1"; empty when it never ran). A run that failed, or printed no answer where
/// the agent's settings look for one, answers with what went wrong, so the person sees it in the
/// thread.
pub fn parse_reply(
    output: &AgentOutput,
    failed: Option<&str>,
    stdout: &str,
    stderr: &str,
) -> Reply {
    let read = read_output(output, stdout);
    match (read, failed) {
        (Some((text, session)), None) => Reply {
            text,
            session,
            failed: false,
        },
        _ => Reply {
            text: failure(failed.unwrap_or(""), stdout, stderr),
            session: None,
            failed: true,
        },
    }
}

/// The answer and the session in `stdout`; `None` when there is no answer or it says it failed.
fn read_output(output: &AgentOutput, stdout: &str) -> Option<(String, Option<String>)> {
    match output.format {
        OutputFormat::Text => {
            let text = stdout.trim();
            (!text.is_empty()).then(|| (text.to_owned(), None))
        }
        OutputFormat::Json => read_values(output, &[json_in(stdout)?]),
        OutputFormat::Lines => {
            let values: Vec<Value> = stdout
                .lines()
                .filter_map(|line| serde_json::from_str(line.trim()).ok())
                .collect();
            read_values(output, &values)
        }
    }
}

/// The JSON object a command printed, even after lines a shell's config printed first.
fn json_in(stdout: &str) -> Option<Value> {
    let lines: Vec<&str> = stdout.lines().collect();
    (0..lines.len())
        .filter(|at| lines[*at].trim_start().starts_with('{'))
        .find_map(|at| serde_json::from_str(lines[at..].join("\n").trim()).ok())
}

fn read_values(output: &AgentOutput, values: &[Value]) -> Option<(String, Option<String>)> {
    if values.iter().any(|value| truthy(at(value, &output.failed))) {
        return None;
    }
    let text = values
        .iter()
        .rev()
        .find_map(|value| at(value, &output.answer).and_then(Value::as_str))?;
    let session = values
        .iter()
        .rev()
        .find_map(|value| at(value, &output.session).and_then(Value::as_str));
    Some((text.to_owned(), session.map(str::to_owned)))
}

/// The value at a dotted path (`part.text`, `content.0.text`); `None` for an empty path.
fn at<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    if path.trim().is_empty() {
        return None;
    }
    path.split('.').try_fold(value, |found, step| match found {
        Value::Array(items) => items.get(step.parse::<usize>().ok()?),
        _ => found.get(step),
    })
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(yes)) => *yes,
        Some(Value::Null) | None => false,
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

fn failure(how: &str, stdout: &str, stderr: &str) -> String {
    let head = if how.is_empty() {
        "The run failed".to_owned()
    } else {
        format!("The run failed ({how})")
    };
    let Some(said) = [stderr.trim(), stdout.trim()]
        .into_iter()
        .find(|text| !text.is_empty())
    else {
        return format!("{head} and printed nothing.");
    };
    let tail: String = said
        .chars()
        .rev()
        .take(1_500)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("{head}:\n\n```\n{tail}\n```")
}
