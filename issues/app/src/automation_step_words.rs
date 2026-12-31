//! A step as the builder's row says it: what it does, and what it was told.

use morgan_issues_model::{Access, AgentKind, BoardView, Step, Trigger};

pub(crate) const fn agent_name(by: AgentKind) -> &'static str {
    match by {
        AgentKind::Claude => "Claude",
        AgentKind::Cursor => "Cursor",
    }
}

pub(crate) const fn access_name(access: Access) -> &'static str {
    match access {
        Access::ReadCode => "Read code",
        Access::EditCode => "Edit code",
        Access::RunCommands => "Run any command",
    }
}

/// The boards a run's issue can be on: the one that starts it, or any.
fn reached<'a>(
    boards: &'a [BoardView],
    trigger: &'a Trigger,
) -> impl Iterator<Item = &'a BoardView> {
    boards.iter().filter(move |board| match trigger {
        Trigger::Column { board: named, .. } => board.id == *named,
        Trigger::Manual | Trigger::Schedule { .. } => true,
    })
}

/// What the column `id` is called where the run can be: every name it goes by.
pub(crate) fn column_name(boards: &[BoardView], trigger: &Trigger, id: &str) -> String {
    let columns = reached(boards, trigger).flat_map(|board| &board.columns);
    let mut names: Vec<&str> = Vec::new();
    for column in columns.filter(|column| column.id == id) {
        if !names.contains(&column.name.as_str()) {
            names.push(&column.name);
        }
    }
    if names.is_empty() {
        id.to_owned()
    } else {
        names.join(" or ")
    }
}

/// The columns a run can move its issue to, each once: a move names a column, not a board.
pub(crate) fn move_choices(boards: &[BoardView], trigger: &Trigger) -> Vec<(String, String)> {
    let columns = reached(boards, trigger).flat_map(|board| &board.columns);
    let mut choices: Vec<(String, String)> = Vec::new();
    for column in columns.filter(|column| column.agents_can_move_here) {
        if !choices.iter().any(|(_, id)| *id == column.id) {
            let name = column_name(boards, trigger, &column.id);
            choices.push((name, column.id.clone()));
        }
    }
    choices
}

pub(crate) fn board_name(boards: &[BoardView], id: &str) -> String {
    let found = boards.iter().find(|board| board.id == id);
    found.map_or_else(|| id.to_owned(), |board| board.name.clone())
}

pub(crate) const fn row_icon(step: &Step) -> &'static str {
    match step {
        Step::Agent(_) => "bot",
        Step::Parallel(_) | Step::If(_) => "arrows-split",
        Step::Ask(_) => "question",
        Step::Move(_) => "arrow-right",
        Step::Comment(_) => "chat-circle-dots",
        Step::File(_) => "note-pencil",
        Step::Run(_) => "square-terminal",
    }
}

/// The row's line, and the smaller one under it.
pub(crate) fn row(
    step: &Step,
    boards: &[BoardView],
    trigger: &Trigger,
) -> (String, Option<String>) {
    let line = match step {
        Step::Agent(agent) => {
            let may = match agent.access {
                Access::ReadCode => "can read code",
                Access::EditCode => "can change code",
                Access::RunCommands => "can run commands",
            };
            let by = agent_name(agent.by);
            let line = format!("Ask {by} ({}), which {may}", agent.name);
            return (line, Some(agent.prompt.clone()));
        }
        Step::Parallel(_) => "Run these at the same time".to_owned(),
        Step::If(condition) => format!("If {} says “{}”", condition.step, condition.says),
        Step::Ask(ask) => format!("Ask you: {}", ask.question),
        Step::Move(column) => format!("Move the issue to {}", column_name(boards, trigger, column)),
        Step::Comment(text) => format!("Comment on the issue: {text}"),
        Step::File(file) => {
            let board = board_name(boards, &file.board);
            format!("Create an issue on {board}: {}", file.title)
        }
        Step::Run(command) => format!("Run `{command}` on this computer"),
    };
    (line, None)
}
