//! The parts of an issue, under its description, and the field that adds one.

use morgan_issues_model::{IssueDraft, IssueView, Priority, RelationView, Write};
use morgan_ui::button::{primary, quiet};
use morgan_ui::kit::component::input::{Escape, Input};
use morgan_ui::kit::component::{ActiveTheme, IconName, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Styled, Window, div,
};

use crate::fold::fold_title;
use crate::issue::{Folded, IssuePage};
use crate::relations_section::row;

impl IssuePage {
    pub(crate) fn render_subtasks(&self, issue: &IssueView, cx: &mut Context<Self>) -> AnyElement {
        let parts: Vec<&RelationView> = issue.relations.iter().filter(|tie| tie.child).collect();
        let folded = self.folded.subtasks && !parts.is_empty();
        let flip = |folded: &mut Folded| folded.subtasks = !folded.subtasks;
        let count = folded.then_some(parts.len());
        let title =
            (!parts.is_empty()).then(|| fold_title("fold-subtasks", "Subtasks", count, flip, cx));
        let shown = parts.iter().filter(|_| !folded);
        let rows: Vec<_> = shown.map(|part| row(issue, part, cx)).collect();
        let add = (!folded).then(|| self.render_new_subtask(cx));
        div()
            .v_flex()
            .gap_1()
            .children(title)
            .children(rows)
            .children(add)
            .into_any_element()
    }

    fn render_new_subtask(&self, cx: &mut Context<Self>) -> AnyElement {
        if !self.part.open {
            let button = quiet("add-subtask", cx)
                .icon(IconName::Plus)
                .label("Add subtask")
                .mx_neg_2p5()
                .on_click(cx.listener(|this, _, window, cx| this.start_part(window, cx)));
            return div().h_flex().child(button).into_any_element();
        }
        let buttons = div()
            .h_flex()
            .gap_2()
            .child(
                quiet("cancel-subtask", cx)
                    .label("Cancel")
                    .on_click(cx.listener(|this, _, _, cx| this.stop_part(cx))),
            )
            .child(
                primary("create-subtask")
                    .label("Add subtask")
                    .on_click(cx.listener(|this, _, window, cx| this.add_part(window, cx))),
            );
        let foot = div().h_flex().justify_end().px_3().child(buttons);
        div()
            .v_flex()
            .gap_2()
            .py_1()
            .rounded(cx.theme().radius)
            .border_1()
            .border_color(cx.theme().border)
            .capture_action(cx.listener(|this, _: &Escape, _, cx| this.stop_part(cx)))
            .child(Input::new(&self.part.title).appearance(false))
            .child(foot)
            .into_any_element()
    }

    fn start_part(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.part.open = true;
        self.part
            .title
            .update(cx, |input, cx| input.focus(window, cx));
        cx.notify();
    }

    fn stop_part(&mut self, cx: &mut Context<Self>) {
        self.part.open = false;
        cx.notify();
    }

    /// Creates what was typed; the field stays open for the next one.
    pub(crate) fn add_part(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let title = self.part.title.read(cx).value().trim().to_owned();
        let Some(parent) = self.key().filter(|_| !title.is_empty()) else {
            return;
        };
        self.part
            .title
            .update(cx, |input, cx| input.set_value("", window, cx));
        cx.emit(Write::CreateIssue(IssueDraft {
            board: None,
            title,
            description: String::new(),
            priority: Priority::None,
            project: None,
            parent: Some(parent),
        }));
    }
}
