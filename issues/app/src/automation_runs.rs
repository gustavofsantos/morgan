//! Running the open automation, and what its runs did.

use morgan_issues_model::{
    Auth, AutomationOp, AutomationReport, AutomationRun, Card, IssueKey, RunState, Trigger,
    needs_issue,
};
use morgan_ui::button::{primary, secondary};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenu, PopupMenuItem};
use morgan_ui::kit::component::{ActiveTheme, Disableable, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, Entity, IntoElement, ParentElement, SharedString, Styled, div,
};
use morgan_ui::layout::{danger, muted};
use morgan_ui::{icon, when};

use crate::Workspace;
use crate::run_question::{run_answers, run_question};
use crate::workspace::Screen;

impl Workspace {
    /// One on a schedule runs as it is; any other is told which issue it is about.
    pub(crate) fn render_run_button(
        &self,
        report: &AutomationReport,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let button = primary("run-automation").disabled(!report.problems.is_empty());
        let id = report.id.clone();
        let trigger = report.automation.as_ref().map(|one| &one.when);
        if matches!(trigger, Some(Trigger::Schedule { .. })) {
            return button
                .label("Run now")
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.run_automation(id.clone(), None, window, cx);
                }))
                .into_any_element();
        }
        let board = match trigger {
            Some(Trigger::Column { board, .. }) => Some(board.clone()),
            Some(Trigger::Manual | Trigger::Schedule { .. }) | None => None,
        };
        let issues = self.data.everything.iter();
        let issues: Vec<Card> = issues
            .filter(|card| board.as_ref().is_none_or(|board| card.board == *board))
            .cloned()
            .collect();
        let view = cx.entity();
        // One that acts on an issue is not offered to run on none.
        let optional = report
            .automation
            .as_ref()
            .is_some_and(|one| !needs_issue(&one.steps));
        button
            .label("Run on…")
            .dropdown_menu(move |menu, _, _| {
                let without = optional.then(|| entry(&view, &id, None, "No issue".to_owned()));
                let entries = issues.iter().map(|card| {
                    let label = format!("{} {}", card.key, card.title);
                    entry(&view, &id, Some(card.key), label)
                });
                entries
                    .fold(
                        without.into_iter().fold(menu, PopupMenu::item),
                        PopupMenu::item,
                    )
                    .scrollable(true)
            })
            .into_any_element()
    }

    pub(crate) fn render_runs(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let runs = self.data.automations.runs.iter().enumerate();
        let runs: Vec<_> = runs
            .map(|(place, run)| {
                // The latest is open until the owner chooses.
                let open = self
                    .open_run
                    .as_ref()
                    .map_or(place == 0, |id| *id == run.id);
                render_run(run, open, cx)
            })
            .collect();
        let empty = runs.is_empty().then(|| muted("It has not run yet", cx));
        div()
            .v_flex()
            .gap_2()
            .child(div().font_semibold().child("Runs"))
            .children(runs)
            .children(empty)
    }
}

fn entry(
    view: &Entity<Workspace>,
    id: &str,
    issue: Option<IssueKey>,
    label: String,
) -> PopupMenuItem {
    let (view, id) = (view.clone(), id.to_owned());
    PopupMenuItem::new(label).on_click(move |_, window, cx| {
        view.update(cx, |this, cx| {
            this.run_automation(id.clone(), issue, window, cx);
        });
    })
}

fn render_run(run: &AutomationRun, open: bool, cx: &mut Context<Workspace>) -> AnyElement {
    let id = run.id.clone();
    let toggle = Button::new(SharedString::from(format!("run-{id}")))
        .ghost()
        .small()
        .icon(icon(if open {
            "chevron-down"
        } else {
            "chevron-right"
        }))
        .label(state(run.state))
        .on_click(cx.listener(move |this, _, _, cx| {
            this.open_run = Some(if open { String::new() } else { id.clone() });
            cx.notify();
        }));
    let issue = run.issue.map(|key| {
        Button::new(SharedString::from(format!("run-issue-{}", run.id)))
            .link()
            .small()
            .label(key.to_string())
            .on_click(cx.listener(move |this, _, window, cx| {
                this.open(Screen::Issue(key), window, cx);
            }))
    });
    let stop = (!run.state.ended()).then(|| {
        let run = run.id.clone();
        secondary(SharedString::from(format!("stop-{run}")))
            .small()
            .label("Stop")
            .on_click(cx.listener(move |this, _, window, cx| {
                let op = AutomationOp::Stop {
                    auth: Auth::Owner,
                    run: run.clone(),
                };
                this.automate(op, window, cx);
            }))
    });
    let head = div()
        .h_flex()
        .items_center()
        .gap_2()
        .child(toggle)
        .children(issue)
        .child(muted(when(run.started_at), cx))
        .child(div().flex_1())
        .children(stop);
    // Open, the question is under the step that asks it.
    let question = (!open)
        .then(|| run_question(run, cx, Workspace::automate))
        .flatten()
        .map(|question| div().pl_8().child(question));
    let steps = open.then(|| render_outputs(run, cx));
    div()
        .v_flex()
        .gap_1()
        .child(head)
        .children(question)
        .children(steps)
        .into_any_element()
}

/// Each step of a run and what it gave.
fn render_outputs(run: &AutomationRun, cx: &mut Context<Workspace>) -> impl IntoElement + use<> {
    // A step that failed says why itself.
    let said = run.steps.iter().any(|step| step.output == run.error);
    let why = (!run.error.is_empty() && !said).then(|| danger(run.error.clone(), cx));
    let steps: Vec<_> = run
        .steps
        .iter()
        .map(|step| {
            let how = (step.state != RunState::Done).then(|| muted(state(step.state), cx));
            let gave = (!step.output.is_empty()).then(|| {
                div()
                    .text_color(cx.theme().muted_foreground)
                    .child(step.output.clone())
            });
            // The step's words are the question's too, as a rule: they are said once.
            let asked = run.question.as_ref();
            let said = asked.is_some_and(|asked| step.label.trim_end().ends_with(&asked.text));
            let answer = if said { run_answers } else { run_question };
            let question = (step.state == RunState::Waiting)
                .then(|| answer(run, cx, Workspace::automate))
                .flatten()
                .map(|question| div().pl_4().pt_1().child(question));
            div()
                .v_flex()
                .child(
                    div()
                        .h_flex()
                        .gap_2()
                        .child(step.label.clone())
                        .children(how),
                )
                .children(gave)
                .children(question)
        })
        .collect();
    div().v_flex().pl_8().gap_2().children(why).children(steps)
}

const fn state(state: RunState) -> &'static str {
    match state {
        RunState::Running => "Running",
        RunState::Waiting => "Waiting for you",
        RunState::Done => "Done",
        RunState::Failed => "Failed",
        RunState::Stopped => "Stopped",
    }
}
