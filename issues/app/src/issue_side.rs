//! What an issue is filed as, at its side: plain rows, each opening its choices.

use morgan_issues_model::{ColumnMark, IssuePatch, IssueView, Write};
use morgan_ui::icon;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::{Side, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, div, rems};
use morgan_ui::layout::muted;

use crate::board_picker::board_picker;
use crate::cards::priority_sign;
use crate::column_mark::mark_icon;
use crate::issue::IssuePage;
use crate::priority_picker::priority_picker;
use crate::project_mark::{mark, project_name, project_picker};
use crate::side_row::{line, side_row};
use crate::text::priority_name;

impl IssuePage {
    pub(crate) fn render_side(
        &self,
        issue: &IssueView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let key = issue.key;
        let page = cx.entity();
        let sign = priority_sign(issue.priority, cx);
        let priority = side_row("priority", sign, priority_name(issue.priority), cx);
        let priority = priority_picker(priority, issue.priority, move |priority, cx| {
            let patch = IssuePatch {
                priority: Some(priority),
                ..IssuePatch::default()
            };
            page.update(cx, |_, cx| cx.emit(Write::EditIssue { issue: key, patch }));
        });
        let of = self
            .projects
            .iter()
            .find(|project| Some(&project.id) == issue.project.as_ref());
        let square = of.map_or_else(div, |of| mark(of.color).size_3p5());
        let name = project_name(issue.project.as_deref(), &self.projects);
        let project = side_row("project", square, name, cx);
        let page = cx.entity();
        let project = project_picker(
            project,
            issue.project.as_deref().unwrap_or_default(),
            &self.projects,
            move |project, cx| {
                let patch = IssuePatch {
                    project: Some(project),
                    ..IssuePatch::default()
                };
                page.update(cx, |_, cx| cx.emit(Write::EditIssue { issue: key, patch }));
            },
        );
        let held = issue.held_by.as_ref().map(|name| {
            let row = line(icon("user"), format!("Held by {name}"), cx);
            div().px_3().py_1().child(row)
        });
        let board = self.boards.iter().find(|board| board.id == issue.board);
        let place = board.map_or_else(String::new, |board| format!("In {}", board.name));
        div()
            .v_flex()
            .w_56()
            .flex_none()
            .p_3()
            // The first line reads across from the issue's title.
            .pt(rems(1.625))
            .child(muted(place, cx).text_sm().px_3().pb_1())
            .child(self.render_column_picker(issue, cx))
            .child(priority)
            .child(project)
            .children(board_picker(issue, &self.boards, cx))
            .children(held)
    }

    fn render_column_picker(
        &self,
        issue: &IssueView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let columns: Vec<_> = self
            .board
            .iter()
            .flat_map(|board| &board.columns)
            .map(|column| {
                let name = SharedString::from(column.name.clone());
                (column.id.clone(), name, column.mark)
            })
            .collect();
        let current = columns.iter().find(|(id, ..)| *id == issue.column);
        let (sign, name) = current.map_or_else(
            || (mark_icon(ColumnMark::Auto), SharedString::default()),
            |(_, name, mark)| (mark_icon(*mark), name.clone()),
        );
        let button = side_row("column", sign, name, cx);
        let (key, page) = (issue.key, cx.entity());
        let at = issue.column.clone();
        button.dropdown_menu(move |menu, _, _| {
            let menu = menu.check_side(Side::Right);
            columns.iter().fold(menu, |menu, (id, name, mark)| {
                let item = PopupMenuItem::new(name.clone())
                    .icon(mark_icon(*mark))
                    .checked(*id == at);
                let (id, page) = (id.clone(), page.clone());
                menu.item(item.on_click(move |_, _, cx| {
                    let write = Write::MoveIssue {
                        issue: key,
                        board: None,
                        column: id.clone(),
                        comment: None,
                    };
                    page.update(cx, |_, cx| cx.emit(write));
                }))
            })
        })
    }
}
