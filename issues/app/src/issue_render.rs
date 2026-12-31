//! The issue's page: the text and the comments, with its column and priority at the side.

use morgan_issues_model::IssueView;
use morgan_ui::button::{quiet, secondary};
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::input::Textarea;
use morgan_ui::kit::component::text::TextView;
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, div, rems,
};

use morgan_ui::{icon, layout::title_input};

use crate::activity::render_activity;
use crate::issue::{IssuePage, PageRequest};
use crate::issue_workspaces::issue_workspaces;
use crate::relations_section::render_relations;
use crate::run_question::run_question;

impl Render for IssuePage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(issue) = self.issue.clone() else {
            return div().flex_1();
        };
        let main = div()
            .v_flex()
            .w_full()
            .max_w(rems(52.))
            .gap_2()
            .p_6()
            .pt_4()
            .child(title_input(self.title.input()).flex_none())
            .children(self.render_questions(cx))
            .child(self.render_description(&issue, cx))
            .child(self.render_subtasks(&issue, cx))
            .child(render_relations(&issue, self.folded.relations, cx))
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
            let done = secondary("done-description")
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
                quiet("edit-description", cx)
                    .mx_neg_2p5()
                    .icon(icon("pencil-simple"))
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
}

impl IssuePage {
    /// What automations are waiting to hear about this issue.
    fn render_questions(&self, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let asking = self.asking.clone();
        asking
            .iter()
            .filter_map(|run| {
                let heading = format!("{} asks you", run.name);
                run_question(run, heading, cx, |_, op, _, cx| {
                    cx.emit(PageRequest::Automation(op));
                })
            })
            .collect()
    }
}
