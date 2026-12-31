//! The open automation, laid out as an issue's page: its steps and runs, what starts it and what it
//! can change at the side.

use morgan_issues_model::{AutomationReport, Trigger};
use morgan_ui::button::secondary;
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, div, rems,
};
use morgan_ui::layout::{danger, muted};

use crate::Workspace;
use crate::automation_edit::read_only;
use crate::automation_saving::name_automation;
use crate::automation_switch::switch;
use crate::automation_trigger_form::edit_trigger;
use crate::automation_words::{Change, changes, starts};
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
        let problems = report.problems.iter();
        let problems: Vec<_> = problems.map(|one| danger(one.clone(), cx)).collect();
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

    fn render_automation_side(
        &self,
        report: &AutomationReport,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let automation = report.automation.as_ref();
        let when = automation.map(|one| {
            let said = starts(&one.when, &self.data.boards, &self.data.automations.boards);
            words("automation-starts")
                .h_auto()
                .py_1()
                .mx_neg_2p5()
                .justify_start()
                .child(div().min_w_0().whitespace_normal().child(said))
                .tooltip("Change what starts it")
                .on_click(cx.listener(|this, _, window, cx| {
                    edit_trigger(this, window, cx);
                }))
        });
        let switch = switch(report, &self.data.automations.boards, cx);
        let while_open = automation
            .is_some_and(|one| matches!(one.when, Trigger::Schedule { .. }))
            .then(|| muted("Only while Morgan is running", cx));
        let mut can: Vec<_> = automation
            .map_or_else(Vec::new, |one| changes(one, &self.data.automations.boards))
            .into_iter()
            .map(|change| change_row(change, cx))
            .collect();
        if can.is_empty() && automation.is_some() {
            can.push(div().child("Nothing, it only reads").into_any_element());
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

fn title(report: &AutomationReport, cx: &mut Context<Workspace>) -> AnyElement {
    let Some(automation) = &report.automation else {
        let id = div().text_2xl().font_semibold().child(report.id.clone());
        return id.into_any_element();
    };
    let name = div()
        .text_2xl()
        .font_semibold()
        .child(automation.name.clone());
    let automation = automation.clone();
    words("rename-automation")
        .large()
        .accessibility_label("Rename")
        .tooltip("Rename")
        .child(name)
        .on_click(cx.listener(move |_, _, window, cx| {
            name_automation(Some(automation.clone()), window, cx);
        }))
        .into_any_element()
}

/// One thing it can change, with the way to take the leave away when an agent has all of it.
fn change_row(change: Change, cx: &mut Context<Workspace>) -> AnyElement {
    let line = div().child(change.text);
    let line = if change.anything {
        line.text_color(cx.theme().warning)
    } else {
        line
    };
    let limit = change.agent.map(|name| {
        let id = SharedString::from(format!("limit-{name}"));
        secondary(id)
            .small()
            .label("Limit to read code")
            .on_click(cx.listener(move |this, _, window, cx| {
                if let Some(mut automation) = this.open_built() {
                    read_only(&mut automation.steps, &name);
                    this.change_automation(automation, window, cx);
                }
            }))
    });
    let limit = limit.map(|limit| div().h_flex().child(limit));
    div()
        .v_flex()
        .gap_1()
        .child(line)
        .children(limit)
        .into_any_element()
}
