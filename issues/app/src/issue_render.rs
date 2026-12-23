//! The issue's page: the text and the comments, with its column and priority at the side.

use morgan_issues_model::{IssuePatch, IssueView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, Textarea};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::text::TextView;
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, Window, div,
};
use morgan_ui::layout::muted;

use crate::activity::render_activity;
use crate::board_picker::board_picker;
use crate::issue::IssuePage;
use crate::issue_workspaces::issue_workspaces;
use crate::priority_picker::priority_picker;
use crate::project_mark::project_picker;
use crate::relations_section::render_relations;

impl Render for IssuePage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(issue) = self.issue.clone() else {
            return div().flex_1();
        };
        let main = div()
            .v_flex()
            .w_full()
            .max_w_128()
            .gap_4()
            .p_6()
            .child(
                div()
                    .mx_neg_3()
                    .text_xl()
                    .font_semibold()
                    .child(Input::new(self.title.input()).large().appearance(false)),
            )
            .child(self.render_description(&issue, cx))
            .child(render_relations(&issue, cx))
            .children(issue_workspaces(self, &issue, cx))
            .child(render_activity(self, &issue, cx));
        div()
            .h_flex()
            .items_stretch()
            .flex_1()
            .min_h_0()
            .child(
                div()
                    .id("issue")
                    .h_flex()
                    .items_start()
                    .justify_center()
                    .flex_1()
                    .min_w_0()
                    .overflow_y_scroll()
                    .child(main),
            )
            .children((!self.properties_hidden).then(|| self.render_side(&issue, cx)))
    }
}

impl IssuePage {
    fn render_description(&self, issue: &IssueView, cx: &mut Context<Self>) -> AnyElement {
        if self.editing {
            let done = Button::new("done-description")
                .small()
                .label("Done")
                .on_click(cx.listener(|this, _, _, cx| this.finish_description(cx)));
            return div()
                .v_flex()
                .gap_2()
                .items_end()
                .child(Textarea::new(self.description.input()))
                .child(done)
                .into_any_element();
        }
        let text = (!issue.description.is_empty())
            .then(|| TextView::markdown("description", issue.description.clone()));
        let label = if text.is_some() {
            "Edit description"
        } else {
            "Add a description"
        };
        div()
            .v_flex()
            .gap_2()
            .items_start()
            .children(text)
            .child(
                Button::new("edit-description")
                    .ghost()
                    .small()
                    .label(label)
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.editing = true;
                        let input = this.description.input().clone();
                        input.update(cx, |input, cx| input.focus(window, cx));
                        cx.notify();
                    })),
            )
            .into_any_element()
    }

    fn render_side(&self, issue: &IssueView, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        div()
            .v_flex()
            .w_56()
            .flex_none()
            .gap_2()
            .p_3()
            .border_l_1()
            .border_color(cx.theme().border)
            .children((self.boards.len() > 1).then(|| muted("Board", cx)))
            .children((self.boards.len() > 1).then(|| board_picker(issue, &self.boards, cx)))
            .child(muted("Column", cx))
            .child(self.render_column_picker(issue, cx))
            .child(muted("Priority", cx))
            .child(render_priority_picker(issue, cx))
            .child(muted("Project", cx))
            .child(self.render_project_picker(issue, cx))
            .children(
                issue
                    .held_by
                    .as_ref()
                    .map(|name| muted(format!("Held by {name}"), cx)),
            )
    }

    fn render_project_picker(
        &self,
        issue: &IssueView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let (key, page) = (issue.key, cx.entity());
        let current = issue.project.as_deref();
        project_picker("project", current, &self.projects, move |project, cx| {
            let patch = IssuePatch {
                project: Some(project),
                ..IssuePatch::default()
            };
            page.update(cx, |_, cx| cx.emit(Write::EditIssue { issue: key, patch }));
        })
    }

    fn render_column_picker(
        &self,
        issue: &IssueView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let columns: Vec<(String, SharedString)> = self
            .board
            .iter()
            .flat_map(|board| &board.columns)
            .map(|column| (column.id.clone(), column.name.clone().into()))
            .collect();
        let current = columns
            .iter()
            .find(|(id, _)| *id == issue.column)
            .map_or_else(SharedString::default, |(_, name)| name.clone());
        let (key, page) = (issue.key, cx.entity());
        Button::new("column")
            .outline()
            .label(current)
            .dropdown_caret(true)
            .dropdown_menu(move |menu, _, _| {
                columns.iter().fold(menu, |menu, (id, name)| {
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

fn render_priority_picker(
    issue: &IssueView,
    cx: &mut Context<IssuePage>,
) -> impl IntoElement + use<> {
    let (key, page) = (issue.key, cx.entity());
    priority_picker("priority", issue.priority, move |priority, cx| {
        let patch = IssuePatch {
            priority: Some(priority),
            ..IssuePatch::default()
        };
        page.update(cx, |_, cx| cx.emit(Write::EditIssue { issue: key, patch }));
    })
}
