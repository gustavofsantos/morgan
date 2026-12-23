//! Taking an issue to another board: it goes where that board's new issues start.

use morgan_issues_model::{BoardSummary, IssueKey, IssueView, Write};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::{Context, IntoElement, SharedString};

use crate::issue::IssuePage;

pub(crate) fn board_picker(
    issue: &IssueView,
    boards: &[BoardSummary],
    cx: &mut Context<IssuePage>,
) -> impl IntoElement + use<> {
    let current = boards.iter().find(|board| board.id == issue.board);
    let current = current.map_or_else(String::new, |board| board.name.clone());
    let choices: Vec<(SharedString, Write)> = boards
        .iter()
        .filter(|board| board.id != issue.board)
        .map(|board| (board.name.clone().into(), arrival(issue.key, board)))
        .collect();
    let page = cx.entity();
    Button::new("board")
        .outline()
        .label(current)
        .dropdown_caret(true)
        .dropdown_menu(move |menu, _, _| {
            choices.iter().fold(menu, |menu, (name, write)| {
                let (write, page) = (write.clone(), page.clone());
                let item = PopupMenuItem::new(name.clone());
                menu.item(item.on_click(move |_, _, cx| {
                    page.update(cx, |_, cx| cx.emit(write.clone()));
                }))
            })
        })
}

fn arrival(issue: IssueKey, board: &BoardSummary) -> Write {
    Write::MoveIssue {
        issue,
        board: Some(board.id.clone()),
        column: board.new_issues_start_in.clone(),
        comment: None,
    }
}
