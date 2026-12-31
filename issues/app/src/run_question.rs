//! A run's question with its two answers, wherever it is shown.

use morgan_issues_model::{Auth, AutomationOp, AutomationRun};
use morgan_ui::button::{primary, secondary};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, Window, div,
};

/// None when the run is not waiting. `answer` is told what to ask of the daemon.
pub(crate) fn run_question<T: 'static>(
    run: &AutomationRun,
    heading: String,
    cx: &mut Context<T>,
    answer: fn(&mut T, AutomationOp, &mut Window, &mut Context<T>),
) -> Option<AnyElement> {
    let question = run.question.as_ref()?;
    let op = |yes| AutomationOp::Answer {
        auth: Auth::Owner,
        run: run.id.clone(),
        question: question.number,
        yes,
    };
    let (yes, no) = (op(true), op(false));
    let yes = primary(SharedString::from(format!("yes-{}", run.id)))
        .small()
        .label("Yes")
        .on_click(cx.listener(move |this, _, window, cx| answer(this, yes.clone(), window, cx)));
    let no = secondary(SharedString::from(format!("no-{}", run.id)))
        .small()
        .label("No")
        .on_click(cx.listener(move |this, _, window, cx| answer(this, no.clone(), window, cx)));
    let block = div()
        .v_flex()
        .gap_2()
        .child(div().font_semibold().child(heading))
        .child(question.text.clone())
        .child(div().h_flex().gap_2().child(yes).child(no));
    Some(block.into_any_element())
}
