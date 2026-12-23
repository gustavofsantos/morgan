//! What an issue is filed as, at its side: each a quiet button that opens its choices.

use morgan_issues_model::{IssuePatch, IssueView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

use crate::board_picker::board_picker;
use crate::cards::priority_icon;
use crate::column_mark::mark_icon;
use crate::issue::IssuePage;
use crate::priority_picker::priority_picker;
use crate::project_mark::{mark, project_name, project_picker};

impl IssuePage {
    pub(crate) fn render_side(
        &self,
        issue: &IssueView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let key = issue.key;
        let page = cx.entity();
        let priority = quiet("priority").icon(priority_icon(issue.priority, cx));
        let priority = priority.child(div().flex_1());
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
        let name = project_name(issue.project.as_deref(), &self.projects);
        let project = quiet("project");
        let project = match of {
            Some(of) => project.child(mark(of.color)),
            None => project,
        };
        let project = project.child(name).child(div().flex_1());
        let page = cx.entity();
        let project = project_picker(project, &self.projects, move |project, cx| {
            let patch = IssuePatch {
                project: Some(project),
                ..IssuePatch::default()
            };
            page.update(cx, |_, cx| cx.emit(Write::EditIssue { issue: key, patch }));
        });
        div()
            .v_flex()
            .w_56()
            .flex_none()
            .gap_1()
            .p_3()
            .border_l_1()
            .border_color(cx.theme().border)
            .child(muted(key.to_string(), cx).px_2().pb_1())
            .children((self.boards.len() > 1).then(|| board_picker(issue, &self.boards, cx)))
            .child(self.render_column_picker(issue, cx))
            .child(priority)
            .child(project)
            .children(
                issue
                    .held_by
                    .as_ref()
                    .map(|name| muted(format!("Held by {name}"), cx).px_2()),
            )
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
        let button = quiet("column");
        let button = match current {
            Some((_, name, mark)) => button
                .icon(mark_icon(*mark))
                .label(name.clone())
                .child(div().flex_1()),
            None => button,
        };
        let (key, page) = (issue.key, cx.entity());
        button.dropdown_menu(move |menu, _, _| {
            columns.iter().fold(menu, |menu, (id, name, _)| {
                let (id, page) = (id.clone(), page.clone());
                menu.item(PopupMenuItem::new(name.clone()).on_click(move |_, _, cx| {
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

/// A row of the side panel: it shows a value, and opens on a click. A button centres what it
/// holds, so each ends with a space that takes what is left and pushes the value to the left.
fn quiet(id: &'static str) -> Button {
    Button::new(id).ghost().w_full()
}
