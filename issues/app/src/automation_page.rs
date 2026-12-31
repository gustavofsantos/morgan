//! The open automation, laid out as an issue's page: its steps and runs, what starts it and what it
//! can change at the side.

use morgan_issues_model::{AutomationReport, Trigger};
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div, rems,
};
use morgan_ui::layout::{danger, muted};

use crate::Workspace;
use crate::automation_switch::switch;
use crate::automation_words::{changes, starts};

impl Workspace {
    pub(crate) fn render_automation(&self, cx: &mut Context<Self>) -> AnyElement {
        let Some(report) = &self.data.automations.open else {
            return div().flex_1().into_any_element();
        };
        let name = report.automation.as_ref().map(|one| one.name.clone());
        let title = div()
            .h_flex()
            .items_center()
            .justify_between()
            .gap_3()
            .child(
                div()
                    .text_2xl()
                    .font_semibold()
                    .child(name.unwrap_or_else(|| report.id.clone())),
            )
            .child(self.render_run_button(report, cx));
        let problems = report.problems.iter();
        let problems: Vec<_> = problems.map(|one| danger(one.clone(), cx)).collect();
        let main = div()
            .v_flex()
            .w_full()
            .max_w(rems(52.))
            .gap_6()
            .p_6()
            .pt_4()
            .child(title)
            .children((!problems.is_empty()).then(|| div().v_flex().children(problems)))
            .child(self.render_steps())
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

    /// The steps in words, those inside others further in.
    fn render_steps(&self) -> impl IntoElement + use<> {
        let lines = self.data.automations.steps.iter();
        // What keeps it from running is said above.
        let lines = lines.filter(|line| !line.starts_with("Not ready: "));
        let steps: Vec<_> = lines
            .map(|line| {
                let text = line.trim_start();
                let depth = (line.len() - text.len()) / 2;
                let indent = u16::try_from(depth).map_or(0., f32::from) * 1.5;
                div().pl(rems(indent)).child(text.to_owned())
            })
            .collect();
        div()
            .v_flex()
            .gap_2()
            .child(div().font_semibold().child("Steps"))
            .children(steps)
    }

    fn render_automation_side(
        &self,
        report: &AutomationReport,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let automation = report.automation.as_ref();
        let when = automation.map(|one| starts(&one.when, &self.data.boards));
        let switch = switch(report, cx);
        let while_open = automation
            .is_some_and(|one| matches!(one.when, Trigger::Schedule { .. }))
            .then(|| muted("Only while Morgan is running", cx));
        let mut can: Vec<_> = automation
            .map_or_else(Vec::new, changes)
            .into_iter()
            .map(|change| {
                let line = div().child(change.text);
                if change.anything {
                    line.text_color(cx.theme().warning)
                } else {
                    line
                }
            })
            .collect();
        if can.is_empty() && automation.is_some() {
            can.push(div().child("Nothing, it only reads"));
        }
        div()
            .id("automation-side")
            .v_flex()
            .flex_none()
            .w_72()
            .p_4()
            .gap_6()
            .overflow_y_scroll()
            .child(
                div()
                    .v_flex()
                    .gap_1()
                    .child(muted("Starts", cx))
                    .children(when)
                    .children(while_open)
                    .children(switch),
            )
            .child(
                div()
                    .v_flex()
                    .gap_2()
                    .child(muted("What it can change", cx))
                    .children(can),
            )
    }
}
