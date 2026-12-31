//! What keeps an automation from running: what it misses, and what it names that is not there.

use morgan_issues_model::{Access, AgentKind, AgentStep, Automation, BoardView, Step, Trigger};

use crate::references::{is_name, quoted};

/// More than this is a program, not an automation.
const STEPS_MAX: usize = 50;
const DEPTH_MAX: usize = 4;

struct Checking<'a> {
    boards: &'a [BoardView],
    trigger: &'a Trigger,
    /// The agent steps met so far: only their answers can be quoted.
    agents: Vec<String>,
    /// Every agent step's name, wherever it is: two cannot share one.
    names: Vec<String>,
    steps: usize,
    found: Vec<String>,
}

/// In the order the file is read; empty when it is ready to run.
#[must_use]
pub fn problems(automation: &Automation, boards: &[BoardView]) -> Vec<String> {
    let mut checking = Checking {
        boards,
        trigger: &automation.when,
        agents: Vec::new(),
        names: Vec::new(),
        steps: 0,
        found: Vec::new(),
    };
    checking.filled("the automation", "name", &automation.name);
    checking.trigger();
    checking.list("steps", &automation.steps, 1);
    if automation.steps.is_empty() {
        checking.say("add at least one step");
    }
    if checking.steps > STEPS_MAX {
        checking.say(format!("it has more than {STEPS_MAX} steps"));
    }
    checking.found
}

impl Checking<'_> {
    fn say(&mut self, what: impl Into<String>) {
        self.found.push(what.into());
    }

    fn trigger(&mut self) {
        match self.trigger {
            Trigger::Manual => {}
            Trigger::Column { board, column } => self.column("when", board, column),
            Trigger::Schedule { at, .. } => {
                if !is_time(at) {
                    self.say(format!("when: `{at}` is not a time, as 16:00"));
                }
            }
        }
    }

    fn column(&mut self, place: &str, board: &str, column: &str) {
        let Some(found) = self.boards.iter().find(|one| one.id == board) else {
            self.say(format!("{place}: there is no board `{board}`"));
            return;
        };
        if !found.columns.iter().any(|one| one.id == column) {
            self.say(format!("{place}: board `{board}` has no column `{column}`"));
        }
    }

    /// A run moves issues as an agent does, so the column has to let agents in.
    fn closed(&mut self, place: &str, column: &str) {
        let trigger = self.trigger;
        let mut found = self
            .boards
            .iter()
            .filter(|board| match trigger {
                Trigger::Column { board: named, .. } => board.id == *named,
                Trigger::Manual | Trigger::Schedule { .. } => true,
            })
            .flat_map(|board| &board.columns)
            .filter(|one| one.id == column)
            .peekable();
        if found.peek().is_some() && found.all(|one| !one.agents_can_move_here) {
            self.say(format!("{place}: only you can move issues to `{column}`"));
        }
    }

    fn filled(&mut self, place: &str, field: &str, value: &str) {
        if value.trim().is_empty() {
            self.say(format!("{place}: the {field} is empty"));
        }
    }

    /// A text with something in it, quoting only answers already given.
    fn text(&mut self, place: &str, field: &str, value: &str) {
        self.filled(place, field, value);
        for name in quoted(value) {
            if !self.agents.iter().any(|agent| agent == name) {
                self.say(format!(
                    "{place}: {{{name}}} is not an agent step before this one"
                ));
            }
        }
    }

    fn list(&mut self, place: &str, steps: &[Step], depth: usize) {
        for (index, step) in steps.iter().enumerate() {
            self.steps += 1;
            let place = format!("{place} {}", index + 1);
            self.step(&place, step, depth);
        }
    }

    fn step(&mut self, place: &str, step: &Step, depth: usize) {
        if depth > DEPTH_MAX {
            self.say(format!("{place}: steps are nested too deeply"));
            return;
        }
        match step {
            Step::Agent(agent) => self.agent(place, agent),
            Step::Parallel(steps) => self.together(place, steps, depth),
            Step::If(condition) => {
                if !self.agents.contains(&condition.step) {
                    let name = &condition.step;
                    self.say(format!(
                        "{place}: `{name}` is not an agent step before this one"
                    ));
                }
                self.filled(place, "words to look for", &condition.says);
                let branches = [
                    ("then", &condition.then),
                    ("otherwise", &condition.otherwise),
                ];
                self.branches(place, branches, depth);
            }
            Step::Ask(ask) => {
                self.needs_an_issue(place);
                self.text(place, "question", &ask.question);
                self.branches(place, [("yes", &ask.yes), ("no", &ask.no)], depth);
            }
            Step::Move(column) => self.move_to(place, column),
            Step::Comment(text) => {
                self.needs_an_issue(place);
                self.text(place, "comment", text);
            }
            Step::File(file) => {
                if !self.boards.iter().any(|board| board.id == file.board) {
                    self.say(format!("{place}: there is no board `{}`", file.board));
                }
                self.text(place, "title", &file.title);
            }
            Step::Run(command) => self.command(place, command),
        }
    }

    fn agent(&mut self, place: &str, agent: &AgentStep) {
        self.filled(place, "name", &agent.name);
        self.text(place, "prompt", &agent.prompt);
        if agent.by == AgentKind::Cursor && agent.access == Access::EditCode {
            self.say(format!(
                "{place}: Cursor cannot change code without running commands; use run_commands"
            ));
        }
        if !agent.name.trim().is_empty() && !is_name(&agent.name) {
            self.say(format!(
                "{place}: a name takes only letters, digits, spaces, - and _"
            ));
        }
        if self.names.contains(&agent.name) {
            let name = &agent.name;
            self.say(format!("{place}: two agent steps are named `{name}`"));
        }
        self.names.push(agent.name.clone());
        self.agents.push(agent.name.clone());
    }

    /// A command is run as written: an answer put in it could be any command.
    fn command(&mut self, place: &str, command: &str) {
        self.filled(place, "command", command);
        for name in quoted(command) {
            if self.agents.iter().any(|agent| agent == name) {
                self.say(format!("{place}: a command cannot quote {{{name}}}"));
            }
        }
    }

    /// Steps started together cannot quote one another.
    fn together(&mut self, place: &str, steps: &[Step], depth: usize) {
        if steps.is_empty() {
            self.say(format!("{place}: nothing runs in it"));
        }
        let before = self.agents.len();
        let mut answered = Vec::new();
        for (index, step) in steps.iter().enumerate() {
            self.steps += 1;
            self.step(&format!("{place}.{}", index + 1), step, depth + 1);
            answered.extend(self.agents.drain(before..));
        }
        self.agents.extend(answered);
    }

    fn branches(&mut self, place: &str, branches: [(&str, &Vec<Step>); 2], depth: usize) {
        if branches.iter().all(|(_, steps)| steps.is_empty()) {
            self.say(format!("{place}: it has no steps"));
        }
        let before = self.agents.len();
        // Only one of the two runs, so neither can be counted on, there or afterwards.
        for (word, steps) in branches {
            self.list(&format!("{place} {word}"), steps, depth + 1);
            self.agents.truncate(before);
        }
    }

    fn needs_an_issue(&mut self, place: &str) {
        if matches!(self.trigger, Trigger::Schedule { .. }) {
            self.say(format!("{place}: a schedule has no issue to act on"));
        }
    }

    fn move_to(&mut self, place: &str, column: &str) {
        self.needs_an_issue(place);
        self.closed(place, column);
        let boards = self.boards;
        match self.trigger {
            Trigger::Column { board, .. } => self.column(place, board, column),
            // Which board the issue is on is known only when it runs.
            Trigger::Manual | Trigger::Schedule { .. } => {
                let mut columns = boards.iter().flat_map(|board| &board.columns);
                if !columns.any(|one| one.id == column) {
                    self.say(format!("{place}: no board has a column `{column}`"));
                }
            }
        }
    }
}

/// `HH:MM`, on a 24 hour clock.
fn is_time(text: &str) -> bool {
    let Some((hour, minute)) = text.split_once(':') else {
        return false;
    };
    let within = |part: &str, below: u8| {
        let digits = part.len() == 2 && part.bytes().all(|byte| byte.is_ascii_digit());
        digits && part.parse::<u8>().is_ok_and(|value| value < below)
    };
    within(hour, 24) && within(minute, 60)
}
