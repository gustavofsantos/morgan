//! The two answers to a run's question, wherever it is shown.

use morgan_issues_model::{Auth, AutomationOp, AutomationRun};
use morgan_ui::button::secondary;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::{
    AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, Window, div,
};

/// None when the run is not waiting. `answer` is told what to ask of the daemon.
pub(crate) fn run_answers<T: 'static>(
    run: &AutomationRun,
    cx: &mut Context<T>,
    answer: fn(&mut T, AutomationOp, &mut Window, &mut Context<T>),
) -> Option<AnyElement> {
    let question = run.question.as_ref()?;
    let button = |word: &str, yes: bool, label: &'static str, cx: &mut Context<T>| {
        let op = AutomationOp::Answer {
            auth: Auth::Owner,
            run: run.id.clone(),
            question: question.number,
            yes,
        };
        secondary(SharedString::from(format!("{word}-{}", run.id)))
            .label(label)
            .on_click(cx.listener(move |this, _, window, cx| answer(this, op.clone(), window, cx)))
    };
    let yes = button("yes", true, "Yes", cx);
    let no = button("no", false, "No", cx);
    let answers = div().h_flex().gap_2().pt_1().child(yes).child(no);
    Some(answers.into_any_element())
}

/// The question with its answers, where its words are not already shown.
pub(crate) fn run_question<T: 'static>(
    run: &AutomationRun,
    cx: &mut Context<T>,
    answer: fn(&mut T, AutomationOp, &mut Window, &mut Context<T>),
) -> Option<AnyElement> {
    let text = run.question.as_ref()?.text.clone();
    let answers = run_answers(run, cx, answer)?;
    let block = div().v_flex().gap_1().child(text).child(answers);
    Some(block.into_any_element())
}
