//! What was said and done on an issue, oldest first, with the box to say more.

use morgan_issues_model::{Actor, HistoryEntry, IssueKey, IssueView, NewComment, Write};
use morgan_ui::button::secondary;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::input::Textarea;
use morgan_ui::kit::component::text::TextView;
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, SharedString, Styled,
    TestSupportExt, div,
};
use morgan_ui::{layout::muted, segmented, tag_color};

use morgan_ui::when;

use crate::activity_questions::{answer_run, asked_under, elsewhere};
use crate::fold::fold_title;
use crate::issue::{Folded, IssuePage, Shown};
use crate::run_question::run_answers;
use crate::text::author;

pub(crate) fn render_activity(
    page: &IssuePage,
    issue: &IssueView,
    cx: &mut Context<IssuePage>,
) -> impl IntoElement + use<> {
    let mut entries: Vec<(&HistoryEntry, bool)> = issue
        .comments
        .iter()
        .map(|entry| (entry, true))
        .chain(issue.history.iter().map(|entry| (entry, false)))
        .filter(|(_, said)| match page.shown {
            Shown::Comments => *said,
            Shown::History => !*said,
            Shown::All => true,
        })
        .collect();
    entries.sort_by_key(|(entry, _)| entry.at);
    let none = (page.shown == Shown::Comments && entries.is_empty())
        .then(|| muted("No comments yet.", cx));
    let folded = page.folded.activity;
    let entries = if folded { Vec::new() } else { entries };
    let none = none.filter(|_| !folded);
    let composed = (!folded && page.shown != Shown::History).then(|| composer(page, cx));
    let (asked, unplaced) = asked_under(&page.asking, &entries);
    // What the owner said after a question answers it.
    let answered_before = entries
        .iter()
        .rposition(|(entry, said)| *said && entry.author == Actor::Owner)
        .map_or(0, |ix| ix + 1);
    let entries: Vec<_> = entries
        .into_iter()
        .enumerate()
        .map(|(ix, (entry, said))| {
            if !said {
                return deed(entry, cx);
            }
            let run = asked.iter().find(|(place, _)| *place == ix);
            let answers = match run {
                // A run waits for its buttons, whatever was said since.
                Some((_, run)) => run_answers(run, cx, answer_run),
                None => (ix >= answered_before && !entry.answers.is_empty())
                    .then(|| answer_buttons(ix, issue.key, &entry.answers, cx)),
            };
            comment(ix, entry, answers, cx)
        })
        .collect();
    div()
        .v_flex()
        .gap_3()
        .pt_4()
        .child(heading(
            page.shown,
            issue.comments.len(),
            page.folded.activity,
            cx,
        ))
        .children(none)
        .children(entries)
        .children(elsewhere(&unplaced, cx))
        .children(composed)
}

/// The title, with the choice of what to list under it.
fn heading(
    shown: Shown,
    comments: usize,
    folded: bool,
    cx: &mut Context<IssuePage>,
) -> impl IntoElement + use<> {
    let choices = [
        ("activity-comments", "Comments", Shown::Comments),
        ("activity-history", "History", Shown::History),
        ("activity-all", "All", Shown::All),
    ];
    let buttons = choices.map(|(id, label, choice)| {
        let button = Button::new(id)
            .label(label)
            .on_click(cx.listener(move |this, _, _, cx| {
                this.shown = choice;
                cx.notify();
            }));
        (button, shown == choice)
    });
    let flip = |folded: &mut Folded| folded.activity = !folded.activity;
    let count = folded.then_some(comments);
    let choices = segmented(buttons, cx);
    div()
        .h_flex()
        .justify_between()
        .items_center()
        .child(fold_title("fold-activity", "Activity", count, flip, cx))
        .children((!folded).then_some(choices))
}

/// One box holding what is being said and the button that says it.
fn composer(page: &IssuePage, cx: &mut Context<IssuePage>) -> impl IntoElement + use<> {
    // Filled rather than outlined: the box around it already has the border.
    let send = secondary("send-comment")
        .border_color(cx.theme().transparent)
        .bg(cx.theme().muted)
        .mr_0p5()
        .mb_0p5()
        .label("Comment")
        .on_click(cx.listener(|this, _, window, cx| this.send_comment(window, cx)));
    let typed = div()
        .id("comment")
        .test_support()
        .flex_1()
        .min_w_0()
        .child(Textarea::new(page.comment.input()).appearance(false));
    div()
        .h_flex()
        .items_end()
        .gap_2()
        .p_1()
        .rounded(cx.theme().radius)
        .border_1()
        .border_color(cx.theme().border)
        .child(typed)
        .child(send)
}

/// One thing that was done, on a line that starts where the comments' text does.
fn deed(entry: &HistoryEntry, cx: &mut Context<IssuePage>) -> AnyElement {
    let who = div().font_semibold().child(author(&entry.author));
    let done = muted(entry.text.clone(), cx);
    div()
        .h_flex()
        .gap_1()
        .pl_9()
        .text_sm()
        .child(who)
        .child(done)
        .child(muted(when(entry.at), cx).pl_2())
        .into_any_element()
}

fn comment(
    ix: usize,
    entry: &HistoryEntry,
    answers: Option<AnyElement>,
    cx: &mut Context<IssuePage>,
) -> AnyElement {
    let name = author(&entry.author);
    let initial: String = name.chars().take(1).collect();
    let face = div()
        .size_6()
        .flex_none()
        .h_flex()
        .justify_center()
        .items_center()
        .rounded_full()
        .bg(tag_color(0))
        .text_xs()
        .text_color(cx.theme().background)
        .child(initial);
    let who = div()
        .h_flex()
        .gap_2()
        .child(div().font_semibold().child(name))
        .child(muted(when(entry.at), cx));
    let said = div()
        .v_flex()
        .flex_1()
        .min_w_0()
        .gap_1()
        .child(who)
        .child(TextView::markdown(("comment", ix), entry.text.clone()))
        .children(answers);
    div()
        .h_flex()
        .items_start()
        .gap_3()
        .child(face)
        .child(said)
        .into_any_element()
}

/// The ready replies of a question: a click says one as the owner.
fn answer_buttons(
    ix: usize,
    issue: IssueKey,
    answers: &[String],
    cx: &mut Context<IssuePage>,
) -> AnyElement {
    let buttons: Vec<_> = answers
        .iter()
        .enumerate()
        .map(|(n, answer)| {
            let body = answer.clone();
            secondary(SharedString::from(format!("answer-{ix}-{n}")))
                .label(answer.clone())
                .on_click(cx.listener(move |_, _, _, cx| {
                    let comment = NewComment {
                        body: body.clone(),
                        answers: Vec::new(),
                    };
                    cx.emit(Write::Comment { issue, comment });
                }))
        })
        .collect();
    div()
        .h_flex()
        .flex_wrap()
        .gap_2()
        .pt_1()
        .children(buttons)
        .into_any_element()
}
