//! A step as the builder's row says it: what it does, and what it was told.

use morgan_issues_model::{Access, AgentKind, BoardView, Step};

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

pub(crate) fn column_name(boards: &[BoardView], id: &str) -> String {
    let mut columns = boards.iter().flat_map(|board| &board.columns);
    let found = columns.find(|column| column.id == id);
    found.map_or_else(|| id.to_owned(), |column| column.name.clone())
}

pub(crate) fn board_name(boards: &[BoardView], id: &str) -> String {
    let found = boards.iter().find(|board| board.id == id);
    found.map_or_else(|| id.to_owned(), |board| board.name.clone())
}

/// The row's line, and the smaller one under it.
pub(crate) fn row(step: &Step, boards: &[BoardView]) -> (String, Option<String>) {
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
        Step::Move(column) => format!("Move the issue to {}", column_name(boards, column)),
        Step::Comment(text) => format!("Comment on the issue: {text}"),
        Step::File(file) => {
            let board = board_name(boards, &file.board);
            format!("Create an issue on {board}: {}", file.title)
        }
        Step::Run(command) => format!("Run `{command}` on this computer"),
    };
    (line, None)
}
