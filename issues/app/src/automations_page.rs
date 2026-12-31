//! The list of automations: what each is called, what starts it and where it stands.

use morgan_issues_model::{AutomationSummary, Trigger};
use morgan_ui::button::primary;
use morgan_ui::kit::component::ActiveTheme;
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, Styled, div};
use morgan_ui::layout::{danger, muted};

use crate::Workspace;
use crate::automation_saving::name_automation;
use crate::automation_words::starts;
use crate::list_page::{list_page, thing_row};

impl Workspace {
    pub(crate) fn render_automations(&self, cx: &mut Context<Self>) -> AnyElement {
        let new = primary("new-automation")
            .label("New automation")
            .on_click(cx.listener(|this, _, window, cx| name_automation(this, None, window, cx)));
        let rows = self
            .data
            .automations
            .all
            .iter()
            .map(|one| self.automation_row(one, cx))
            .collect();
        list_page("automations", new, rows, "No automations yet", cx)
    }

    fn automation_row(&self, one: &AutomationSummary, cx: &mut Context<Self>) -> AnyElement {
        let id = one.id.clone();
        let when = one.when.as_ref();
        let said = when.map(|when| {
            muted(
                starts(when, &self.data.boards, &self.data.automations.boards),
                cx,
            )
        });
        let waiting = self.data.asking.iter().any(|run| run.automation == one.id);
        let waiting = waiting.then(|| {
            div()
                .text_color(cx.theme().warning)
                .child("Waiting for you")
        });
        let wrong = if one.problems > 0 {
            Some(danger("Not ready", cx))
        } else {
            one.changed.then(|| danger("Changed, turn it on again", cx))
        };
        // One run by hand is neither on nor off.
        let timed = when.is_some_and(|when| *when != Trigger::Manual);
        let state = if one.enabled { "On" } else { "Off" };
        let state = timed.then(|| div().w_6().child(state));
        let end = div()
            .children(waiting)
            .children(wrong)
            .children(said)
            .children(state);
        let row_id = format!("automation-{id}");
        thing_row(row_id, "lightning", &one.name, end, cx)
            .on_click(cx.listener(move |this, _, window, cx| {
                this.open_automation(id.clone(), window, cx);
            }))
            .into_any_element()
    }
}
