//! The side of the open automation: whether it is on, what starts it and what it can change.

use morgan_issues_model::{AutomationReport, BoardView, Trigger};
use morgan_ui::button::secondary;
use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, div,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::automation_edit::read_only;
use crate::automation_step_words::board_name;
use crate::automation_switch::switch;
use crate::automation_trigger_form::edit_trigger;
use crate::automation_words::{Change, changes};

/// What starts it, one fact to a row: an icon and its words.
fn facts(when: &Trigger, boards: &[BoardView]) -> Vec<(&'static str, String)> {
    match when {
        Trigger::Manual => vec![("play", "When you run it".to_owned())],
        Trigger::Column { board, column } => {
            let found = boards.iter().find(|one| one.id == *board);
            let named = found.and_then(|one| {
                let mut columns = one.columns.iter();
                columns.find(|one| one.id == *column)
            });
            let column = named.map_or_else(|| column.clone(), |one| one.name.clone());
            vec![
                ("lightning", "An issue enters a column".to_owned()),
                ("kanban", board_name(boards, board)),
                ("columns", column),
            ]
        }
        Trigger::Schedule { days, at } => {
            let days: Vec<_> = days.iter().map(|day| format!("{day:?}")).collect();
            let days = if days.is_empty() {
                "Every day".to_owned()
            } else {
                days.join(", ")
            };
            vec![("lightning", format!("At {at}")), ("calendar", days)]
        }
    }
}

impl Workspace {
    pub(crate) fn render_automation_side(
        &self,
        report: &AutomationReport,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let automation = report.automation.as_ref();
        let boards = &self.data.automations.boards;
        let starts =
            automation.map(|one| {
                let rows = facts(&one.when, boards).into_iter().enumerate().map(
                    |(place, (sign, words))| {
                        let id = if place == 0 {
                            "automation-starts".into()
                        } else {
                            SharedString::from(format!("automation-starts-{place}"))
                        };
                        start_row(id, sign, words, cx)
                    },
                );
                div().v_flex().children(rows.collect::<Vec<_>>())
            });
        let switch = switch(report, boards, cx);
        let while_open = automation
            .is_some_and(|one| matches!(one.when, Trigger::Schedule { .. }))
            .then(|| muted("Only while Morgan is running", cx));
        let mut can: Vec<_> = automation
            .map_or_else(Vec::new, |one| changes(one, boards))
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
                    .gap_2()
                    .child(muted("Automation", cx))
                    .children(switch)
                    .children(starts)
                    .children(while_open),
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

fn start_row(
    id: SharedString,
    sign: &'static str,
    words: String,
    cx: &mut Context<Workspace>,
) -> AnyElement {
    let content = div()
        .h_flex()
        .w_full()
        .min_w_0()
        .gap_2()
        .child(icon(sign).small())
        .child(div().min_w_0().whitespace_normal().child(words.clone()));
    Button::new(id)
        .ghost()
        .h_auto()
        .py_1()
        .mx_neg_2()
        .justify_start()
        .accessibility_label(words)
        .tooltip("Change what starts it")
        .child(content)
        .on_click(cx.listener(|this, _, window, cx| edit_trigger(this, window, cx)))
        .into_any_element()
}

/// One thing it can change, with the way to take the leave away when an agent has all of it.
fn change_row(change: Change, cx: &mut Context<Workspace>) -> AnyElement {
    let (sign, color) = if change.anything {
        ("triangle-alert", cx.theme().warning)
    } else {
        ("check", cx.theme().foreground)
    };
    let limit = change.agent.map(|name| {
        let id = SharedString::from(format!("limit-{name}"));
        let button = secondary(id)
            .small()
            .label("Limit to read code")
            .on_click(cx.listener(move |this, _, window, cx| {
                if let Some(mut automation) = this.open_built() {
                    read_only(&mut automation.steps, &name);
                    this.change_automation(automation, window, cx);
                }
            }));
        div().h_flex().child(button)
    });
    let words = div()
        .v_flex()
        .flex_1()
        .min_w_0()
        .gap_1()
        .child(div().text_color(color).child(change.text))
        .children(limit);
    div()
        .h_flex()
        .items_start()
        .gap_2()
        .child(div().pt_1().text_color(color).child(icon(sign).small()))
        .child(words)
        .into_any_element()
}
