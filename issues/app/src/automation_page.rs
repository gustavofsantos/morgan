//! The open automation, laid out as an issue's page: its steps and runs, what starts it and what it
//! can change at the side.

use morgan_issues_model::AutomationReport;
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div, rems,
};
use morgan_ui::layout::danger;

use crate::Workspace;
use crate::automation_saving::name_automation;
use crate::picker::words;

impl Workspace {
    pub(crate) fn render_automation(&self, cx: &mut Context<Self>) -> AnyElement {
        let Some(report) = &self.data.automations.open else {
            return div().flex_1().into_any_element();
        };
        let title = div()
            .h_flex()
            .items_center()
            .justify_between()
            .gap_3()
            .child(title(report, cx))
            .child(self.render_run_button(report, cx));
        // A new one says what it lacks by having nothing but "Add step".
        let empty = report
            .automation
            .as_ref()
            .is_some_and(|one| one.steps.is_empty());
        let problems = report.problems.iter();
        let problems = problems.filter(|one| !(empty && *one == "add at least one step"));
        let problems: Vec<_> = problems.map(|one| danger(said(one), cx)).collect();
        let builder = report
            .automation
            .as_ref()
            .map(|one| self.render_builder(one, cx));
        let main = div()
            .v_flex()
            .w_full()
            .max_w(rems(52.))
            .gap_6()
            .p_6()
            .pt_4()
            .child(title)
            .children((!problems.is_empty()).then(|| div().v_flex().children(problems)))
            .children(builder)
            .child(self.render_preview(cx))
            .child(self.render_runs(cx));
        div()
            .h_flex()
            .items_stretch()
            .flex_1()
            .min_h_0()
            .child(
                div()
                    .id("automation")
                    .h_flex()
                    .items_start()
                    .justify_center()
                    .flex_1()
                    .min_w_0()
                    .overflow_y_scroll()
                    .child(main),
            )
            .child(self.render_automation_side(report, cx))
            .into_any_element()
    }
}

fn title(report: &AutomationReport, cx: &mut Context<Workspace>) -> AnyElement {
    let Some(automation) = &report.automation else {
        let id = div().text_2xl().font_semibold().child(report.id.clone());
        return id.into_any_element();
    };
    let current = automation.name.clone();
    let name = div()
        .text_2xl()
        .font_semibold()
        .child(automation.name.clone());
    words("rename-automation")
        .large()
        .mx_neg_3()
        .accessibility_label("Rename")
        .tooltip("Rename")
        .child(name)
        .on_click(cx.listener(move |this, _, window, cx| {
            name_automation(this, Some(current.clone()), window, cx);
        }))
        .into_any_element()
}

/// A problem of a step as the page puts it.
fn said(problem: &str) -> String {
    match problem.strip_prefix("steps ") {
        Some(rest) => format!("Step {rest}"),
        None => problem.to_owned(),
    }
}
