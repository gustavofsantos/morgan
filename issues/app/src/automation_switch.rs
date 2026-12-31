//! Turning the open automation on or off. One that can change things on its own is asked about
//! first.

use morgan_issues_model::{Auth, AutomationOp, AutomationReport, BoardView, Trigger};
use morgan_ui::button::primary;
use morgan_ui::kit::component::switch::Switch;
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{
    AnyElement, Context, IntoElement, ParentElement, Styled, WeakEntity, Window, div,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::automation_words::changes;
use crate::dialog_footer::cancel;

/// None for one that only runs when asked: there is nothing to turn on.
pub(crate) fn switch(
    report: &AutomationReport,
    boards: &[BoardView],
    cx: &mut Context<Workspace>,
) -> Option<AnyElement> {
    let automation = report.automation.as_ref()?;
    if automation.when == Trigger::Manual {
        return None;
    }
    let id = report.id.clone();
    let name = automation.name.clone();
    let risks: Vec<String> = changes(automation, boards)
        .into_iter()
        .filter(|change| change.anything)
        .map(|change| change.text)
        .collect();
    let on = automation.enabled;
    let switch = Switch::new("automation-on")
        .checked(on)
        .label(if on { "On" } else { "Off" })
        .on_click(cx.listener(move |this, on: &bool, window, cx| {
            if *on && !risks.is_empty() {
                ask_enable(&id, &name, &risks, window, cx);
            } else {
                this.enable(id.clone(), *on, window, cx);
            }
        }));
    let changed = report
        .changed
        .then(|| muted("It changed: turn it on again", cx));
    let both = div()
        .pt_2()
        .v_flex()
        .gap_1()
        .child(switch)
        .children(changed);
    Some(both.into_any_element())
}

impl Workspace {
    fn enable(&mut self, id: String, on: bool, window: &mut Window, cx: &mut Context<Self>) {
        let op = AutomationOp::Enable {
            auth: Auth::Owner,
            id,
            on,
        };
        self.automate(op, window, cx);
    }
}

fn ask_enable(
    id: &str,
    name: &str,
    risks: &[String],
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let owner: WeakEntity<Workspace> = cx.weak_entity();
    let (id, title, risks) = (id.to_owned(), format!("Turn on {name}?"), risks.to_vec());
    window.open_dialog(cx, move |dialog, _, cx| {
        let (owner, id) = (owner.clone(), id.clone());
        let turn_on = primary("turn-on")
            .label("Turn on")
            .on_click(move |_, window, cx| {
                window.close_dialog(cx);
                // The window can be gone only while it closes.
                drop(owner.update(cx, |this, cx| this.enable(id.clone(), true, window, cx)));
            });
        let buttons = div()
            .h_flex()
            .justify_end()
            .gap_2()
            .pt_3()
            .child(cancel("cancel-turn-on", cx))
            .child(turn_on);
        let body = div()
            .v_flex()
            .text_sm()
            .child(muted("It will start by itself, without asking you.", cx))
            .children(risks.iter().map(|risk| div().pt_2().child(risk.clone())))
            .child(buttons);
        dialog.title(title.clone()).child(body)
    });
}
