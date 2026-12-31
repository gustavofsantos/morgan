//! A step while it is being written: every field any kind asks for, and the step they make.

use morgan_issues_model::{
    Access, AgentKind, AgentStep, Condition, NewIssueStep, Priority, Question, Step,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Agent,
    Parallel,
    If,
    Ask,
    Move,
    Comment,
    File,
    Run,
}

/// In the order the menu offers them.
pub(crate) const KINDS: [(Kind, &str); 8] = [
    (Kind::Agent, "Ask an agent"),
    (Kind::Parallel, "Run steps at the same time"),
    (Kind::If, "If an answer says something"),
    (Kind::Ask, "Ask you"),
    (Kind::Move, "Move the issue"),
    (Kind::Comment, "Comment on the issue"),
    (Kind::File, "Create an issue"),
    (Kind::Run, "Run a command"),
];

pub(crate) struct Draft {
    pub kind: Kind,
    /// The agent's name, or the agent a condition looks at.
    pub name: String,
    /// The prompt, comment, question, command, title or words looked for.
    pub text: String,
    pub by: AgentKind,
    pub access: Access,
    /// The column moved to, or the board a new issue goes to.
    pub target: String,
    pub priority: Priority,
    /// What is inside stays when the step's own fields change.
    before: Option<Step>,
}

impl Draft {
    pub(crate) fn new(kind: Kind) -> Self {
        Self {
            kind,
            name: String::new(),
            text: String::new(),
            by: AgentKind::default(),
            access: Access::default(),
            target: String::new(),
            priority: Priority::None,
            before: None,
        }
    }

    pub(crate) fn of(step: &Step) -> Self {
        let mut draft = match step {
            Step::Agent(agent) => Self {
                name: agent.name.clone(),
                text: agent.prompt.clone(),
                by: agent.by,
                access: agent.access,
                ..Self::new(Kind::Agent)
            },
            Step::Parallel(_) => Self::new(Kind::Parallel),
            Step::If(condition) => Self {
                name: condition.step.clone(),
                text: condition.says.clone(),
                ..Self::new(Kind::If)
            },
            Step::Ask(ask) => Self::with_text(Kind::Ask, &ask.question),
            Step::Move(column) => Self {
                target: column.clone(),
                ..Self::new(Kind::Move)
            },
            Step::Comment(text) => Self::with_text(Kind::Comment, text),
            Step::File(file) => Self {
                text: file.title.clone(),
                target: file.board.clone(),
                priority: file.priority,
                ..Self::new(Kind::File)
            },
            Step::Run(command) => Self::with_text(Kind::Run, command),
        };
        draft.before = Some(step.clone());
        draft
    }

    fn with_text(kind: Kind, text: &str) -> Self {
        Self {
            text: text.to_owned(),
            ..Self::new(kind)
        }
    }

    /// None while something the kind needs is missing.
    pub(crate) fn step(&self) -> Option<Step> {
        let filled = |value: &str| {
            let value = value.trim();
            (!value.is_empty()).then(|| value.to_owned())
        };
        let before = self.before.as_ref();
        Some(match self.kind {
            Kind::Agent => Step::Agent(AgentStep {
                name: filled(&self.name)?,
                by: self.by,
                access: self.access,
                prompt: filled(&self.text)?,
            }),
            Kind::Parallel => Step::Parallel(Vec::new()),
            Kind::If => {
                let (then, otherwise) = match before {
                    Some(Step::If(old)) => (old.then.clone(), old.otherwise.clone()),
                    _ => (Vec::new(), Vec::new()),
                };
                Step::If(Condition {
                    step: filled(&self.name)?,
                    says: filled(&self.text)?,
                    then,
                    otherwise,
                })
            }
            Kind::Ask => {
                let (yes, no) = match before {
                    Some(Step::Ask(old)) => (old.yes.clone(), old.no.clone()),
                    _ => (Vec::new(), Vec::new()),
                };
                Step::Ask(Question {
                    question: filled(&self.text)?,
                    yes,
                    no,
                })
            }
            Kind::Move => Step::Move(filled(&self.target)?),
            Kind::Comment => Step::Comment(filled(&self.text)?),
            Kind::File => Step::File(NewIssueStep {
                board: filled(&self.target)?,
                title: filled(&self.text)?,
                priority: self.priority,
            }),
            Kind::Run => Step::Run(filled(&self.text)?),
        })
    }
}
