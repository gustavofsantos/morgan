//! Threads and messages in the agents' mailboxes. Anyone writes a message: the person from the app,
//! an MCP client (a CI monitor, another agent), or the agent itself when its run ends. A message that
//! is not the mailbox agent's own wakes the agent.

use morgan_protocol::{
    Address, Agent, Author, Item, Kind, Message, Sent, Thread, ThreadContent, ThreadSummary,
    Written,
};

use crate::agents::{any_agent, find_agent, live_agents};
use crate::items::{all, get, to_value};
use crate::rights::Right;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx};

const SUBJECT_MAX: usize = 200;
const BODY_MAX: usize = 20_000;
const KEY_MAX: usize = 200;

/// A message to post: to a mailbox, in a thread of it or in a new one.
#[derive(Clone, Debug, Default)]
pub struct Post {
    /// The agent's id, address or mailbox name.
    pub agent: String,
    pub thread: Option<String>,
    pub subject: Option<String>,
    pub body: String,
    /// The thread with this key in the mailbox, opened with it when there is none.
    pub key: Option<String>,
    /// The message's own id: a message with the same `once` in the mailbox means it was sent.
    pub once: Option<String>,
}

/// Where a post lands: the thread, and whether it was opened for it.
struct Landing {
    thread: Thread,
    created: bool,
}

impl Core {
    /// The threads of one mailbox, or of all, latest message first.
    pub fn list_threads(
        &mut self,
        ctx: &Ctx,
        agent: Option<&str>,
    ) -> Result<Vec<ThreadSummary>, CoreError> {
        let tx = self.store.begin()?;
        let ws = ctx.workspace.as_str();
        let agents = live_agents(tx.as_ref(), ws)?;
        let only = agent
            .map(|key| find_agent(tx.as_ref(), ws, key))
            .transpose()?;
        let mut found = Vec::new();
        for agent in agents
            .iter()
            .filter(|a| only.as_ref().is_none_or(|o| o.id == a.id))
        {
            for thread in threads_of(tx.as_ref(), ws, &agent.id)? {
                let messages = messages_of(tx.as_ref(), ws, &agent.id, &thread.id)?;
                let parked = crate::requests::parked_in(tx.as_ref(), ws, &agent.id, &thread.id)?;
                if let Some(summary) = summary(thread, agent, messages, parked) {
                    found.push(summary);
                }
            }
        }
        found.sort_by_key(|b| std::cmp::Reverse(b.last.created_at));
        Ok(found)
    }

    pub fn open_thread(&mut self, ctx: &Ctx, id: &str) -> Result<ThreadContent, CoreError> {
        let tx = self.store.begin()?;
        content(tx.as_ref(), &ctx.workspace, id, 2)
    }

    /// Posts a message. Unless the mailbox's agent wrote it, the agent gets a run for its thread.
    pub fn post_message(&mut self, ctx: &Ctx, post: Post) -> Result<Written<Message>, CoreError> {
        self.post(ctx, post).map(|(written, _)| written)
    }

    /// Sends to a mailbox, as MCP's `mailbox_send` and `morgan send` do: by thread, by key or in a
    /// new thread, and only once for a given `once`.
    pub fn send_mail(&mut self, ctx: &Ctx, post: Post) -> Result<Sent, CoreError> {
        if post.key.is_some() && post.thread.is_some() {
            return Err(CoreError::invalid(
                "Passe a thread ou a chave (key), não as duas",
            ));
        }
        let tx = self.store.begin()?;
        let ws = ctx.workspace.as_str();
        let agent = find_agent(tx.as_ref(), ws, &post.agent)?;
        let once = post.once.as_deref().map(clean_once).transpose()?;
        if let Some(sent) = once
            .as_deref()
            .map(|once| already_sent(tx.as_ref(), ws, &agent, once))
            .transpose()?
            .flatten()
        {
            return Ok(sent);
        }
        drop(tx);
        let mailbox = format!("#{}", agent.mailbox);
        let (written, landing) = self.post(ctx, Post { once, ..post })?;
        Ok(Sent {
            mailbox,
            thread: landing.thread.address,
            message: written.value.address,
            key: landing.thread.key,
            created: landing.created,
            duplicate: false,
        })
    }

    fn post(&mut self, ctx: &Ctx, post: Post) -> Result<(Written<Message>, Landing), CoreError> {
        let body = clean_body(&post.body)?;
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Mail, at, None);
        let ws = ctx.workspace.clone();
        let agent = find_agent(writer.tx.as_ref(), &ws, &post.agent)?;
        let landing = land(&mut writer, &ws, &agent, &post)?;
        if is_agent(&ctx.author, &agent) {
            read_up(&mut writer, &ws, &agent, &landing.thread)?;
        }
        let message = write_message(&mut writer, ctx, &landing.thread, body, post.once)?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        self.wake_unless_own(ctx, &agent, &landing.thread.id);
        let written = Written {
            value: message,
            change,
        };
        Ok((written, landing))
    }

    /// Forwards a thread to another mailbox: a new thread there carries it along, with the person's
    /// note as its first message.
    pub fn forward_thread(
        &mut self,
        ctx: &Ctx,
        id: &str,
        to: &str,
        note: &str,
    ) -> Result<Written<Thread>, CoreError> {
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Mail, at, None);
        let ws = ctx.workspace.clone();
        let source = thread(writer.tx.as_ref(), &ws, id)?;
        let agent = find_agent(writer.tx.as_ref(), &ws, to)?;
        let note = note.trim();
        let body = if note.is_empty() { "Forwarded." } else { note };
        let origin = Origin {
            forwarded_from: Some(source.id),
            key: None,
        };
        let thread = new_thread(&mut writer, &agent, source.subject.clone(), origin)?;
        write_message(&mut writer, ctx, &thread, clean_body(body)?, None)?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        self.wake_unless_own(ctx, &agent, &thread.id);
        Ok(Written {
            value: thread,
            change,
        })
    }

    pub fn resolve_thread(
        &mut self,
        ctx: &Ctx,
        id: &str,
        resolved: bool,
    ) -> Result<Written<Thread>, CoreError> {
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Mail, at, None);
        let old = thread(writer.tx.as_ref(), &ctx.workspace, id)?;
        let new = Thread {
            resolved_at: resolved.then_some(old.resolved_at.unwrap_or(at)),
            ..old.clone()
        };
        writer.update(thread_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    fn wake_unless_own(&self, ctx: &Ctx, agent: &Agent, thread: &str) {
        if !is_agent(&ctx.author, agent) {
            self.events.wake(&agent.id, thread);
        }
    }
}

/// Whether `author` is the agent itself, answering in its own mailbox.
pub(crate) fn is_agent(author: &Author, agent: &Agent) -> bool {
    matches!(author, Author::Agent { name } if *name == agent.name)
}

fn summary(
    thread: Thread,
    agent: &Agent,
    messages: Vec<Message>,
    parked: u32,
) -> Option<ThreadSummary> {
    let count = u32::try_from(messages.len()).unwrap_or(u32::MAX);
    let last = messages.into_iter().last()?;
    let needs_you = parked > 0 || (thread.resolved_at.is_none() && last.author != Author::Person);
    Some(ThreadSummary {
        thread,
        mailbox: agent.mailbox.clone(),
        last,
        count,
        needs_you,
        parked,
    })
}

/// A thread with its messages and, `depth` levels down, the threads it was forwarded from.
pub(crate) fn content(
    tx: &dyn Tx,
    ws: &str,
    id: &str,
    depth: u8,
) -> Result<ThreadContent, CoreError> {
    let thread = thread(tx, ws, id)?;
    let agent = any_agent(tx, ws, &thread.agent_id)?;
    let forwarded = match (&thread.forwarded_from, depth) {
        (Some(from), 1..) => Some(Box::new(content(tx, ws, from, depth - 1)?)),
        _ => None,
    };
    Ok(ThreadContent {
        messages: messages_of(tx, ws, &agent.id, &thread.id)?,
        requests: crate::requests::of_thread(tx, ws, &agent.id, &thread.id)?,
        mailbox: agent.mailbox,
        thread,
        forwarded,
    })
}

/// The item behind a mailbox address, for `read`.
pub(crate) fn read(tx: &dyn Tx, ws: &str, address: &Address) -> Result<Option<Item>, CoreError> {
    let id = address.id.as_str();
    Ok(match address.kind {
        Kind::Agent => get::<Agent>(tx, ws, RecordKind::Agent, id)?.map(Item::Agent),
        Kind::Thread => match get::<Thread>(tx, ws, RecordKind::Thread, id)? {
            Some(_) => Some(Item::Thread(content(tx, ws, id, 2)?)),
            None => None,
        },
        Kind::Request => crate::requests::get_request(tx, ws, id)?.map(Item::Request),
        _ => get::<Message>(tx, ws, RecordKind::Message, id)?.map(Item::Message),
    })
}

pub(crate) fn thread(tx: &dyn Tx, ws: &str, id: &str) -> Result<Thread, CoreError> {
    let id = id.strip_prefix("morgan://thread/").unwrap_or(id);
    get::<Thread>(tx, ws, RecordKind::Thread, id)?
        .ok_or_else(|| CoreError::not_found(format!("A thread {id}")))
}

fn open_thread_of(tx: &dyn Tx, ws: &str, agent: &Agent, id: &str) -> Result<Thread, CoreError> {
    let found = thread(tx, ws, id)?;
    if found.agent_id != agent.id {
        return Err(CoreError::invalid(format!(
            "A thread {id} não é da mailbox #{}",
            agent.mailbox
        )));
    }
    Ok(found)
}

pub(crate) fn threads_of(tx: &dyn Tx, ws: &str, agent: &str) -> Result<Vec<Thread>, CoreError> {
    all(tx, ws, RecordKind::Thread, Some(agent))
}

/// A thread's messages, oldest first.
pub(crate) fn messages_of(
    tx: &dyn Tx,
    ws: &str,
    agent: &str,
    thread: &str,
) -> Result<Vec<Message>, CoreError> {
    let mut messages: Vec<Message> = all(tx, ws, RecordKind::Message, Some(agent))?;
    messages.retain(|message| message.thread_id == thread);
    messages.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
    Ok(messages)
}

/// Where a new thread comes from: the thread it carries along, or the key it is about.
struct Origin {
    forwarded_from: Option<String>,
    key: Option<String>,
}

/// The thread a post goes to: the one it names, the one with its key, or a new one.
fn land(
    writer: &mut Writer<'_>,
    ws: &str,
    agent: &Agent,
    post: &Post,
) -> Result<Landing, CoreError> {
    if let Some(id) = &post.thread {
        let thread = open_thread_of(writer.tx.as_ref(), ws, agent, id)?;
        return Ok(Landing {
            thread,
            created: false,
        });
    }
    let key = post.key.as_deref().map(clean_key).transpose()?;
    if let Some(key) = &key
        && let Some(thread) = keyed_thread(writer.tx.as_ref(), ws, agent, key)?
    {
        return Ok(Landing {
            thread,
            created: false,
        });
    }
    // A keyed thread opened without a subject is called by its key.
    let subject = post.subject.as_deref().or(key.as_deref());
    let subject = clean_subject(subject.unwrap_or_default())?;
    let origin = Origin {
        forwarded_from: None,
        key,
    };
    let thread = new_thread(writer, agent, subject, origin)?;
    Ok(Landing {
        thread,
        created: true,
    })
}

/// The thread of `agent`'s mailbox with `key`.
pub(crate) fn keyed_thread(
    tx: &dyn Tx,
    ws: &str,
    agent: &Agent,
    key: &str,
) -> Result<Option<Thread>, CoreError> {
    Ok(threads_of(tx, ws, &agent.id)?
        .into_iter()
        .find(|thread| thread.key.as_deref() == Some(key)))
}

/// What a post with `once` did the first time, if a message of the mailbox has it.
fn already_sent(
    tx: &dyn Tx,
    ws: &str,
    agent: &Agent,
    once: &str,
) -> Result<Option<Sent>, CoreError> {
    let messages: Vec<Message> = all(tx, ws, RecordKind::Message, Some(&agent.id))?;
    let Some(found) = messages
        .into_iter()
        .find(|message| message.once.as_deref() == Some(once))
    else {
        return Ok(None);
    };
    let thread = thread(tx, ws, &found.thread_id)?;
    Ok(Some(Sent {
        mailbox: format!("#{}", agent.mailbox),
        thread: thread.address,
        message: found.address,
        key: thread.key,
        created: false,
        duplicate: true,
    }))
}

fn new_thread(
    writer: &mut Writer<'_>,
    agent: &Agent,
    subject: String,
    origin: Origin,
) -> Result<Thread, CoreError> {
    let id = crate::new_id();
    let thread = Thread {
        address: Address::thread(&id),
        id,
        agent_id: agent.id.clone(),
        subject,
        forwarded_from: origin.forwarded_from,
        created_at: writer.at,
        resolved_at: None,
        seen: None,
        key: origin.key,
    };
    writer.create(thread_ref(&thread), &to_value(&thread))?;
    Ok(thread)
}

/// Writes a message; a resolved thread opens again.
/// An agent that answers in its own thread has read it: what it has seen moves to the thread's
/// last message, so the task shows its answer and not a failed run.
fn read_up(
    writer: &mut Writer<'_>,
    ws: &str,
    agent: &Agent,
    thread: &Thread,
) -> Result<(), CoreError> {
    let messages = messages_of(writer.tx.as_ref(), ws, &agent.id, &thread.id)?;
    let Some(last) = messages.last().map(|message| message.id.clone()) else {
        return Ok(());
    };
    if thread.seen.as_ref() == Some(&last) {
        return Ok(());
    }
    let read = Thread {
        seen: Some(last),
        ..thread.clone()
    };
    writer.update(thread_ref(&read), &to_value(thread), &to_value(&read))
}

pub(crate) fn write_message(
    writer: &mut Writer<'_>,
    ctx: &Ctx,
    thread: &Thread,
    body: String,
    once: Option<String>,
) -> Result<Message, CoreError> {
    if thread.resolved_at.is_some() {
        let open = Thread {
            resolved_at: None,
            ..thread.clone()
        };
        writer.update(thread_ref(&open), &to_value(thread), &to_value(&open))?;
    }
    let id = crate::new_id();
    let message = Message {
        address: Address::message(&id),
        id,
        thread_id: thread.id.clone(),
        agent_id: thread.agent_id.clone(),
        author: ctx.author.clone(),
        body,
        created_at: writer.at,
        once,
    };
    let record = RecordRef {
        kind: RecordKind::Message,
        id: &message.id,
        board: &message.agent_id,
    };
    writer.create(record, &to_value(&message))?;
    Ok(message)
}

pub(crate) fn thread_ref(thread: &Thread) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Thread,
        id: &thread.id,
        board: &thread.agent_id,
    }
}

fn clean_subject(subject: &str) -> Result<String, CoreError> {
    let subject = subject.trim();
    let count = subject.chars().count();
    if count == 0 || count > SUBJECT_MAX {
        return Err(CoreError::invalid(format!(
            "Uma thread nova pede um assunto de 1 a {SUBJECT_MAX} caracteres"
        )));
    }
    Ok(subject.to_owned())
}

pub(crate) fn clean_body(body: &str) -> Result<String, CoreError> {
    let body = body.trim();
    let count = body.chars().count();
    if count == 0 || count > BODY_MAX {
        return Err(CoreError::invalid(format!(
            "Uma mensagem tem de 1 a {BODY_MAX} caracteres"
        )));
    }
    Ok(body.to_owned())
}

/// A thread's key: 1 to 200 characters with no spaces, like `jira:SUP-123`.
fn clean_key(key: &str) -> Result<String, CoreError> {
    clean_token(key, "A chave (key)")
}

fn clean_once(once: &str) -> Result<String, CoreError> {
    clean_token(once, "O id de once")
}

fn clean_token(value: &str, what: &str) -> Result<String, CoreError> {
    let value = value.trim();
    let count = value.chars().count();
    if count == 0 || count > KEY_MAX || value.chars().any(char::is_whitespace) {
        return Err(CoreError::invalid(format!(
            "{what} tem de 1 a {KEY_MAX} caracteres, sem espaços"
        )));
    }
    Ok(value.to_owned())
}
