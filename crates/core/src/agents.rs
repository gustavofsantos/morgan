//! The agents Morgan runs. Only the person creates, changes or removes one; each has a mailbox whose
//! name is unique among the live agents.

use morgan_protocol::{Address, Agent, AgentInit, AgentPatch, Author, Written};

use crate::items::{all, get, to_value};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx};

/// The command an agent runs unless its settings say otherwise: Claude Code, resuming the agent's
/// session or starting one with its instructions.
pub const DEFAULT_COMMAND: &str = "claude -p \"$MORGAN_PROMPT\" --output-format json
{% if model %}--model \"$MORGAN_MODEL\"{% endif %}
{% if session %}--resume \"$MORGAN_SESSION\"{% else %}--append-system-prompt \"$MORGAN_INSTRUCTIONS\"{% endif %}
{% for n in more_repos %}--add-dir \"$MORGAN_REPO_{{ n }}\" {% endfor %}";

/// What the agent is told once, when its session starts.
pub const DEFAULT_INSTRUCTIONS: &str = "You are {{ name }}, the agent of the mailbox #{{ mailbox }} in Morgan. \
Each turn brings the new messages of one thread. Answer in plain text or Markdown: your answer is \
posted in that thread as your reply.";

/// What the agent reads for each new message.
pub const DEFAULT_TEMPLATE: &str = "Subject: {{ subject }}\nMessages:\n{{ messages }}\
{% if note %}\nForwarding note: {{ note }}{% endif %}";

const NAME_MAX: usize = 80;

impl Core {
    /// The live agents, by name.
    pub fn list_agents(&mut self, ctx: &Ctx) -> Result<Vec<Agent>, CoreError> {
        let tx = self.store.begin()?;
        let mut agents = live_agents(tx.as_ref(), &ctx.workspace)?;
        agents.sort_by_key(|agent| agent.name.to_lowercase());
        Ok(agents)
    }

    pub fn create_agent(
        &mut self,
        ctx: &Ctx,
        init: AgentInit,
    ) -> Result<Written<Agent>, CoreError> {
        person_only(ctx)?;
        let at = self.now();
        let mut writer = Writer::new(
            self.store.begin()?,
            ctx,
            crate::rights::Right::Any,
            at,
            None,
        );
        let id = crate::new_id();
        let agent = Agent {
            address: Address::agent(&id),
            id,
            name: clean_name(&init.name)?,
            mailbox: clean_mailbox(&init.mailbox)?,
            repositories: clean_repositories(init.repositories),
            model: init.model.and_then(non_empty),
            instructions: init
                .instructions
                .unwrap_or_else(|| DEFAULT_INSTRUCTIONS.to_owned()),
            template: init.template.unwrap_or_else(|| DEFAULT_TEMPLATE.to_owned()),
            command: init
                .command
                .and_then(non_empty)
                .unwrap_or_else(|| DEFAULT_COMMAND.to_owned()),
            output: init.output.unwrap_or_default(),
            session: None,
            created_at: at,
            archived_at: None,
        };
        crate::runs::check(&agent)?;
        unique_mailbox(writer.tx.as_ref(), &ctx.workspace, &agent)?;
        writer.create(agent_ref(&agent), &to_value(&agent))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: agent,
            change,
        })
    }

    pub fn update_agent(
        &mut self,
        ctx: &Ctx,
        id: &str,
        patch: AgentPatch,
    ) -> Result<Written<Agent>, CoreError> {
        person_only(ctx)?;
        let at = self.now();
        let mut writer = Writer::new(
            self.store.begin()?,
            ctx,
            crate::rights::Right::Any,
            at,
            None,
        );
        let old = live_agent(writer.tx.as_ref(), &ctx.workspace, id)?;
        let new = patched(old.clone(), patch)?;
        crate::runs::check(&new)?;
        unique_mailbox(writer.tx.as_ref(), &ctx.workspace, &new)?;
        writer.update(agent_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    /// Archives an agent. Its threads stay readable by address; Undo brings it back.
    pub fn remove_agent(&mut self, ctx: &Ctx, id: &str) -> Result<Written<Agent>, CoreError> {
        person_only(ctx)?;
        let at = self.now();
        let mut writer = Writer::new(
            self.store.begin()?,
            ctx,
            crate::rights::Right::Any,
            at,
            None,
        );
        let old = live_agent(writer.tx.as_ref(), &ctx.workspace, id)?;
        let new = Agent {
            archived_at: Some(at),
            ..old.clone()
        };
        writer.update(agent_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

/// An agent from settings that may not be saved, with the defaults a new agent gets; nothing checked
/// but what a run needs.
pub(crate) fn draft(init: AgentInit) -> Agent {
    Agent {
        id: String::new(),
        address: String::new(),
        name: non_empty(init.name).unwrap_or_else(|| "Test".to_owned()),
        mailbox: non_empty(init.mailbox).unwrap_or_else(|| "test".to_owned()),
        repositories: clean_repositories(init.repositories),
        model: init.model.and_then(non_empty),
        instructions: init
            .instructions
            .unwrap_or_else(|| DEFAULT_INSTRUCTIONS.to_owned()),
        template: init.template.unwrap_or_else(|| DEFAULT_TEMPLATE.to_owned()),
        command: init
            .command
            .and_then(non_empty)
            .unwrap_or_else(|| DEFAULT_COMMAND.to_owned()),
        output: init.output.unwrap_or_default(),
        session: None,
        created_at: 0,
        archived_at: None,
    }
}

fn patched(mut agent: Agent, patch: AgentPatch) -> Result<Agent, CoreError> {
    if let Some(name) = patch.name {
        agent.name = clean_name(&name)?;
    }
    if let Some(mailbox) = patch.mailbox {
        agent.mailbox = clean_mailbox(&mailbox)?;
    }
    if let Some(repositories) = patch.repositories {
        agent.repositories = clean_repositories(repositories);
    }
    if let Some(model) = patch.model {
        agent.model = model.and_then(non_empty);
    }
    if let Some(instructions) = patch.instructions {
        agent.instructions = instructions;
    }
    if let Some(template) = patch.template {
        agent.template = template;
    }
    if let Some(command) = patch.command {
        agent.command = non_empty(command).unwrap_or_else(|| DEFAULT_COMMAND.to_owned());
    }
    if let Some(output) = patch.output {
        agent.output = output;
    }
    if let Some(session) = patch.session {
        agent.session = session.and_then(non_empty);
    }
    Ok(agent)
}

pub(crate) fn agent_ref(agent: &Agent) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Agent,
        id: &agent.id,
        board: &agent.id,
    }
}

fn person_only(ctx: &Ctx) -> Result<(), CoreError> {
    match ctx.author {
        Author::Person => Ok(()),
        Author::Agent { .. } => Err(CoreError::invalid(
            "only the person creates, changes or removes agents",
        )),
    }
}

pub(crate) fn live_agents(tx: &dyn Tx, ws: &str) -> Result<Vec<Agent>, CoreError> {
    let agents: Vec<Agent> = all(tx, ws, RecordKind::Agent, None)?;
    Ok(agents
        .into_iter()
        .filter(|agent| agent.archived_at.is_none())
        .collect())
}

/// An agent by id, archived or not.
pub(crate) fn any_agent(tx: &dyn Tx, ws: &str, id: &str) -> Result<Agent, CoreError> {
    get::<Agent>(tx, ws, RecordKind::Agent, id)?
        .ok_or_else(|| CoreError::not_found(format!("Agent {id}")))
}

pub(crate) fn live_agent(tx: &dyn Tx, ws: &str, id: &str) -> Result<Agent, CoreError> {
    Some(any_agent(tx, ws, id)?)
        .filter(|agent| agent.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("Agent {id}")))
}

/// A live agent by id, address, or mailbox name with or without the `#`.
pub(crate) fn find_agent(tx: &dyn Tx, ws: &str, key: &str) -> Result<Agent, CoreError> {
    let key = key.strip_prefix("morgan://agent/").unwrap_or(key);
    let name = key.trim_start_matches('#');
    live_agents(tx, ws)?
        .into_iter()
        .find(|agent| agent.id == key || agent.mailbox == name)
        .ok_or_else(|| CoreError::not_found(format!("Mailbox {key}")))
}

fn unique_mailbox(tx: &dyn Tx, ws: &str, agent: &Agent) -> Result<(), CoreError> {
    let taken = live_agents(tx, ws)?
        .into_iter()
        .any(|other| other.id != agent.id && other.mailbox == agent.mailbox);
    if taken {
        return Err(CoreError::invalid(format!(
            "Mailbox #{} already exists",
            agent.mailbox
        )));
    }
    Ok(())
}

fn clean_name(name: &str) -> Result<String, CoreError> {
    let name = name.trim();
    let count = name.chars().count();
    if count == 0 || count > NAME_MAX {
        return Err(CoreError::invalid(format!(
            "An agent's name has 1 to {NAME_MAX} characters"
        )));
    }
    Ok(name.to_owned())
}

/// A mailbox name: lowercase letters, digits and hyphens; the `#` is added by whoever shows it.
pub(crate) fn clean_mailbox(name: &str) -> Result<String, CoreError> {
    let name = name.trim().trim_start_matches('#');
    let valid = !name.is_empty()
        && name.len() <= 40
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !valid {
        return Err(CoreError::invalid(
            "A mailbox name uses lowercase letters, numbers and hyphens",
        ));
    }
    Ok(name.to_owned())
}

fn clean_repositories(repositories: Vec<String>) -> Vec<String> {
    repositories.into_iter().filter_map(non_empty).collect()
}

fn non_empty(text: String) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}
