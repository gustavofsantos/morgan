//! A run of an agent: one call of its command (`claude -p`) for the new messages of one thread. The
//! core builds the call and records the answer; the daemon spawns the process between the two. A run
//! shows in the app as a work on the agent's mailbox while it lasts.

use morgan_protocol::{Agent, Author, Message, Thread, Work, Written};
use serde_json::Value;

use crate::agents::{agent_ref, live_agent};
use crate::items::to_value;
use crate::mail::{content, is_agent, thread, thread_ref, write_message};
use crate::rights::Right;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx};

/// What the daemon runs: the program and its arguments, in the agent's first repository.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunInput {
    pub agent: String,
    pub thread: String,
    pub argv: Vec<String>,
    pub dir: Option<String>,
    /// The last message the run carries.
    pub seen: String,
}

/// What a run answered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reply {
    pub text: String,
    /// The session to resume next time; `None` keeps the one the agent had.
    pub session: Option<String>,
    /// The run failed: the agent hasn't read the thread's messages, so the next run carries them again.
    pub failed: bool,
}

impl Core {
    /// The call for `agent`'s run on `thread`, and the start of its work; `None` when the agent or the
    /// thread is gone, or nothing in the thread is new to the agent.
    pub fn start_run(
        &mut self,
        ctx: &Ctx,
        agent: &str,
        thread_id: &str,
    ) -> Result<Option<RunInput>, CoreError> {
        let tx = self.store.begin()?;
        let ws = ctx.workspace.as_str();
        let Ok(agent) = live_agent(tx.as_ref(), ws, agent) else {
            return Ok(None);
        };
        let found = content(tx.as_ref(), ws, thread_id, 2)?;
        let project = projects_of(tx.as_ref(), ws, &agent.id)?;
        drop(tx);
        let unread = unread(&agent, &found.thread, &found.messages);
        let Some(last) = unread.last().map(|m| m.id.clone()) else {
            return Ok(None);
        };
        let forwarded = found
            .forwarded
            .as_deref()
            .filter(|_| found.thread.seen.is_none());
        let mut lines: Vec<String> = Vec::new();
        if let Some(from) = forwarded {
            lines.push(format!(
                "Forwarded from #{}, \"{}\":",
                from.mailbox, from.thread.subject
            ));
            lines.extend(from.messages.iter().map(said));
        }
        lines.extend(unread.iter().map(|message| said(message)));
        let note = forwarded
            .and_then(|_| unread.first())
            .map(|m| m.body.clone());
        let vars = Vars {
            agent: &agent,
            subject: &found.thread.subject,
            messages: lines.join("\n\n"),
            note: note.unwrap_or_default(),
            project,
        };
        let input = RunInput {
            agent: agent.id.clone(),
            thread: found.thread.id.clone(),
            argv: argv(&agent, &vars)?,
            dir: agent.repositories.first().cloned(),
            seen: last,
        };
        self.begin_work(ctx, &agent, &found.thread.id);
        Ok(Some(input))
    }

    /// Posts the run's answer in the thread as the agent's message, keeps its session, and ends the
    /// run's work. Only a run that worked moves what the agent has read: after a failed one, the next
    /// run carries the same messages again, with any that came since.
    pub fn finish_run(
        &mut self,
        ctx: &Ctx,
        input: &RunInput,
        reply: Reply,
    ) -> Result<Written<Message>, CoreError> {
        self.end_work(&input.agent);
        let at = self.now();
        let tx = self.store.begin()?;
        let agent = live_agent(tx.as_ref(), &ctx.workspace, &input.agent)?;
        let as_agent = Ctx {
            author: Author::Agent {
                name: agent.name.clone(),
            },
            connection: None,
            token: None,
            ..ctx.clone()
        };
        let mut writer = Writer::new(tx, &as_agent, Right::Any, at, None);
        let old = thread(writer.tx.as_ref(), &ctx.workspace, &input.thread)?;
        let found = Thread {
            seen: Some(input.seen.clone()),
            ..old.clone()
        };
        if !reply.failed {
            writer.update(thread_ref(&found), &to_value(&old), &to_value(&found))?;
        }
        if let Some(session) = reply.session.filter(|s| agent.session.as_ref() != Some(s)) {
            let new = Agent {
                session: Some(session),
                ..agent.clone()
            };
            writer.update(agent_ref(&new), &to_value(&agent), &to_value(&new))?;
        }
        let body = crate::mail::clean_body(&reply.text)
            .unwrap_or_else(|_| "(The agent answered with nothing.)".to_owned());
        let now = if reply.failed { &old } else { &found };
        let message = write_message(&mut writer, &as_agent, now, body, None)?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: message,
            change,
        })
    }

    fn begin_work(&mut self, ctx: &Ctx, agent: &Agent, thread: &str) {
        let work = Work {
            id: crate::new_id(),
            board: agent.id.clone(),
            author: Author::Agent {
                name: agent.name.clone(),
            },
            started_at: self.now(),
            ended_at: None,
        };
        self.runs.push((ctx.workspace.clone(), work.clone()));
        self.running.push((work.id.clone(), thread.to_owned()));
        self.events.work(work);
    }

    fn end_work(&mut self, agent: &str) {
        let at = self.now();
        let (ended, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut self.runs)
            .into_iter()
            .partition(|(_, work)| work.board == agent);
        self.runs = kept;
        self.running
            .retain(|(work, _)| !ended.iter().any(|(_, gone)| gone.id == *work));
        for (_, work) in ended {
            self.events.work(Work {
                ended_at: Some(at),
                ..work
            });
        }
    }

    /// The threads the runs going on in `ctx`'s workspace read.
    pub(crate) fn running_threads(&self, ctx: &Ctx) -> Vec<String> {
        let works: Vec<String> = self.run_works(ctx).map(|work| work.id).collect();
        self.running
            .iter()
            .filter(|(work, _)| works.contains(work))
            .map(|(_, thread)| thread.clone())
            .collect()
    }

    /// The runs going on in `ctx`'s workspace, as works.
    pub(crate) fn run_works(&self, ctx: &Ctx) -> impl Iterator<Item = Work> + '_ {
        let ws = ctx.workspace.clone();
        self.runs
            .iter()
            .filter(move |(at, _)| *at == ws)
            .map(|(_, work)| work.clone())
    }
}

/// The messages others wrote after the last one the agent read in a run.
fn unread<'a>(agent: &Agent, thread: &Thread, messages: &'a [Message]) -> Vec<&'a Message> {
    let after = messages
        .iter()
        .position(|m| thread.seen.as_ref() == Some(&m.id))
        .map_or(0, |at| at + 1);
    messages[after..]
        .iter()
        .filter(|m| !is_agent(&m.author, agent))
        .collect()
}

fn said(message: &Message) -> String {
    let who = match &message.author {
        Author::Person => "the person",
        Author::Agent { name } => name.as_str(),
    };
    format!("From {who}:\n{}", message.body)
}

struct Vars<'a> {
    agent: &'a Agent,
    subject: &'a str,
    /// The projects the agent is linked to, by name.
    project: String,
    messages: String,
    note: String,
}

/// The names of the projects `agent` is linked to, as one line.
fn projects_of(tx: &dyn crate::Tx, ws: &str, agent: &str) -> Result<String, CoreError> {
    let names: Vec<String> = crate::projects::live_projects(tx, ws)?
        .into_iter()
        .filter(|project| project.agents.iter().any(|id| id == agent))
        .map(|project| project.name)
        .collect();
    Ok(names.join(", "))
}

/// Refuses instructions or a template that do not render.
pub(crate) fn check(agent: &Agent) -> Result<(), CoreError> {
    let vars = Vars {
        agent,
        subject: "",
        messages: String::new(),
        note: String::new(),
        project: String::new(),
    };
    render(&agent.instructions, &vars)?;
    render(&agent.template, &vars).map(drop)
}

fn render(template: &str, vars: &Vars<'_>) -> Result<String, CoreError> {
    let env = minijinja::Environment::new();
    let context = minijinja::context! {
        name => vars.agent.name,
        mailbox => vars.agent.mailbox,
        repos => vars.agent.repositories.join(", "),
        subject => vars.subject,
        messages => vars.messages,
        note => vars.note,
        project => vars.project,
    };
    env.render_str(template, context).map_err(|error| {
        CoreError::invalid(format!(
            "O modelo ou as instruções do agente têm um erro: {error}"
        ))
    })
}

/// `claude -p <prompt> --output-format json`, resuming the agent's session, or starting one with its
/// instructions.
fn argv(agent: &Agent, vars: &Vars<'_>) -> Result<Vec<String>, CoreError> {
    let mut argv: Vec<String> = agent
        .command
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    argv.extend(["-p".into(), render(&agent.template, vars)?]);
    argv.extend(["--output-format".into(), "json".into()]);
    match &agent.session {
        Some(session) => argv.extend(["--resume".into(), session.clone()]),
        None => argv.extend([
            "--append-system-prompt".into(),
            render(&agent.instructions, vars)?,
        ]),
    }
    if let Some(model) = &agent.model {
        argv.extend(["--model".into(), model.clone()]);
    }
    for repo in agent.repositories.iter().skip(1) {
        argv.extend(["--add-dir".into(), repo.clone()]);
    }
    Ok(argv)
}

/// Reads what `claude -p --output-format json` printed. `failed` is `None` when the command ended
/// well, or how it ended otherwise ("exit code 1"; empty when it never ran). A run that failed, or
/// printed something else, answers with what went wrong, so the person sees it in the thread.
pub fn parse_reply(failed: Option<&str>, stdout: &str, stderr: &str) -> Reply {
    let parsed: Option<Value> = serde_json::from_str(stdout.trim()).ok();
    let text = parsed
        .as_ref()
        .and_then(|value| value.get("result"))
        .and_then(Value::as_str);
    let session = parsed
        .as_ref()
        .and_then(|value| value.get("session_id"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    match text {
        Some(text) if failed.is_none() => Reply {
            text: text.to_owned(),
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
