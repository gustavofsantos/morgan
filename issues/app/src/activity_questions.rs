//! Where the questions of waiting runs are answered on an issue's page.

use morgan_issues_model::{AutomationOp, AutomationRun, HistoryEntry};
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, Styled, Window, div};

use crate::issue::{IssuePage, PageRequest};
use crate::run_question::run_question;
use crate::text::author;

/// Which shown entry asks each waiting run's question, and the runs whose comment is not listed.
pub(crate) fn asked_under<'a>(
    asking: &'a [AutomationRun],
    entries: &[(&HistoryEntry, bool)],
) -> (Vec<(usize, &'a AutomationRun)>, Vec<&'a AutomationRun>) {
    let (mut under, mut unplaced) = (Vec::new(), Vec::new());
    for run in asking {
        let Some(question) = &run.question else {
            continue;
        };
        let asks = |(entry, said): &(&HistoryEntry, bool)| {
            *said && entry.text == question.text && author(&entry.author) == run.name
        };
        match entries.iter().rposition(asks) {
            Some(place) => under.push((place, run)),
            None => unplaced.push(run),
        }
    }
    (under, unplaced)
}

/// A question whose comment is not on the screen, or could not be written yet.
pub(crate) fn elsewhere(runs: &[&AutomationRun], cx: &mut Context<IssuePage>) -> Vec<AnyElement> {
    let block = |run: &&AutomationRun| {
        let question = run_question(run, cx, answer_run)?;
        let who = div().font_semibold().child(run.name.clone());
        let block = div().v_flex().gap_1().pl_9().child(who).child(question);
        Some(block.into_any_element())
    };
    runs.iter().filter_map(block).collect()
}

pub(crate) fn answer_run(
    _: &mut IssuePage,
    op: AutomationOp,
    _: &mut Window,
    cx: &mut Context<IssuePage>,
) {
    cx.emit(PageRequest::Automation(op));
}
