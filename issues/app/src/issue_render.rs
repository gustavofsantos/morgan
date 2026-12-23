//! The issue's page: the text and the comments, with its column and priority at the side.

use morgan_issues_model::{HistoryEntry, IssuePatch, IssueView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, Textarea};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::text::TextView;
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, TestSupportExt, Window, div,
};
use morgan_ui::layout::muted;

use crate::issue::IssuePage;
use crate::priority_picker::priority_picker;
use crate::text::{ago, author};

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
            .child(self.render_activity(&issue, cx));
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
            .child(self.render_side(&issue, cx))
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

    fn render_activity(
        &self,
        issue: &IssueView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let mut entries: Vec<(&HistoryEntry, bool)> = issue
            .comments
            .iter()
            .map(|entry| (entry, true))
            .chain(issue.history.iter().map(|entry| (entry, false)))
            .collect();
        entries.sort_by_key(|(entry, _)| entry.at);
        let entries: Vec<_> = entries
            .into_iter()
            .enumerate()
            .map(|(ix, (entry, said))| render_entry(ix, entry, said, cx))
            .collect();
        div()
            .v_flex()
            .gap_3()
            .pt_4()
            .border_t_1()
            .border_color(cx.theme().border)
            .child(div().font_semibold().child("Activity"))
            .children(entries)
            .child(
                div()
                    .id("comment")
                    .test_support()
                    .child(Textarea::new(self.comment.input())),
            )
            .child(
                div().h_flex().justify_end().child(
                    Button::new("send-comment")
                        .label("Comment")
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.send_comment(window, cx);
                        })),
                ),
            )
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
            .child(muted("Column", cx))
            .child(self.render_column_picker(issue, cx))
            .child(muted("Priority", cx))
            .child(render_priority_picker(issue, cx))
            .children(
                issue
                    .held_by
                    .as_ref()
                    .map(|name| muted(format!("Held by {name}"), cx)),
            )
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

/// A comment in full, or one quiet line of history.
fn render_entry(
    ix: usize,
    entry: &HistoryEntry,
    said: bool,
    cx: &mut Context<IssuePage>,
) -> AnyElement {
    let who = format!("{} · {}", author(&entry.author), ago(entry.at));
    if !said {
        return muted(format!("{who} · {}", entry.text), cx).into_any_element();
    }
    div()
        .v_flex()
        .gap_1()
        .child(muted(who, cx))
        .child(TextView::markdown(("comment", ix), entry.text.clone()))
        .into_any_element()
}
