//! What was said and done on an issue, oldest first, with the box to say more.

use morgan_issues_model::{Actor, HistoryEntry, IssueKey, IssueView, NewComment, Write};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::input::Textarea;
use morgan_ui::kit::component::text::TextView;
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, SharedString, Styled,
    TestSupportExt, div,
};
use morgan_ui::layout::muted;

use crate::issue::IssuePage;
use crate::text::{ago, author};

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
        .collect();
    entries.sort_by_key(|(entry, _)| entry.at);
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
                let who = format!("{} · {}", author(&entry.author), ago(entry.at));
                return muted(format!("{who} · {}", entry.text), cx).into_any_element();
            }
            let answers = (ix >= answered_before && !entry.answers.is_empty())
                .then(|| answer_buttons(ix, issue.key, &entry.answers, cx));
            comment(ix, entry, answers, cx)
        })
        .collect();
    div()
        .v_flex()
        .gap_3()
        .pt_4()
        .border_t_1()
        .border_color(cx.theme().border)
        .child(div().font_semibold().child("Activity"))
        .children(entries)
        .child(
            div()
                .id("comment")
                .test_support()
                .child(Textarea::new(page.comment.input())),
        )
        .child(
            div().h_flex().justify_end().child(
                Button::new("send-comment")
                    .label("Comment")
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.send_comment(window, cx);
                    })),
            ),
        )
}

fn comment(
    ix: usize,
    entry: &HistoryEntry,
    answers: Option<AnyElement>,
    cx: &mut Context<IssuePage>,
) -> AnyElement {
    let who = format!("{} · {}", author(&entry.author), ago(entry.at));
    div()
        .v_flex()
        .gap_1()
        .child(muted(who, cx))
        .child(TextView::markdown(("comment", ix), entry.text.clone()))
        .children(answers)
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
            Button::new(SharedString::from(format!("answer-{ix}-{n}")))
                .small()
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
