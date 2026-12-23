//! Taking an issue to another board: it goes where that board's new issues start.

use morgan_issues_model::{BoardSummary, IssueKey, IssueView, Write};
use morgan_ui::icon;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::{AnyElement, Context, IntoElement, SharedString};

use crate::issue::IssuePage;
use crate::side_row::side_row;

/// One other board is a click away; with more, the row asks which.
pub(crate) fn board_picker(
    issue: &IssueView,
    boards: &[BoardSummary],
    cx: &mut Context<IssuePage>,
) -> Option<AnyElement> {
    let choices: Vec<(SharedString, Write)> = boards
        .iter()
        .filter(|board| board.id != issue.board)
        .map(|board| (board.name.clone().into(), arrival(issue.key, board)))
        .collect();
    let page = cx.entity();
    let arrow = icon("arrow-right");
    match choices.as_slice() {
        [] => None,
        [(name, write)] => {
            let write = write.clone();
            let row = side_row("board", arrow, format!("Move to {name}"), cx);
            let row = row.on_click(move |_, _, cx| {
                page.update(cx, |_, cx| cx.emit(write.clone()));
            });
            Some(row.into_any_element())
        }
        _ => Some(menu_of(
            side_row("board", arrow, "Move to…", cx),
            choices,
            page,
        )),
    }
}

fn menu_of(
    row: Button,
    choices: Vec<(SharedString, Write)>,
    page: morgan_ui::kit::Entity<IssuePage>,
) -> AnyElement {
    row.dropdown_menu(move |menu, _, _| {
        choices.iter().fold(menu, |menu, (name, write)| {
            let (write, page) = (write.clone(), page.clone());
            let item = PopupMenuItem::new(name.clone());
            menu.item(item.on_click(move |_, _, cx| {
                page.update(cx, |_, cx| cx.emit(write.clone()));
            }))
        })
    })
    .into_any_element()
}

fn arrival(issue: IssueKey, board: &BoardSummary) -> Write {
    Write::MoveIssue {
        issue,
        board: Some(board.id.clone()),
        column: board.new_issues_start_in.clone(),
        comment: None,
    }
}
