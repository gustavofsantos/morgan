//! The issues this one is tied to, under its description.

use morgan_issues_model::{IssueView, RelationView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, IconName, Sizable, StyledExt};
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

use crate::issue::{IssuePage, PageRequest};

pub(crate) fn render_relations(
    issue: &IssueView,
    cx: &mut Context<IssuePage>,
) -> impl IntoElement + use<> {
    let rows: Vec<_> = issue
        .relations
        .iter()
        .map(|tie| row(issue, tie, cx))
        .collect();
    div()
        .v_flex()
        .gap_2()
        .pt_4()
        .border_t_1()
        .border_color(cx.theme().border)
        .items_start()
        .child(div().font_semibold().child("Relations"))
        .children(rows)
        .child(
            Button::new("add-relation")
                .ghost()
                .small()
                .icon(IconName::Plus)
                .label("Add relation…")
                .on_click(cx.listener(|_, _, _, cx| cx.emit(PageRequest::AddRelation))),
        )
}

fn row(issue: &IssueView, tie: &RelationView, cx: &mut Context<IssuePage>) -> AnyElement {
    let (key, other, word) = (issue.key, tie.other, tie.id.clone());
    let id = format!("{}-{}", tie.id, other.0);
    let label = format!("{other} {}", tie.title);
    div()
        .h_flex()
        .w_full()
        .gap_2()
        .child(div().w_24().flex_none().child(muted(tie.name.clone(), cx)))
        .child(
            div().h_flex().flex_1().min_w_0().child(
                Button::new(SharedString::from(format!("open-{id}")))
                    .ghost()
                    .small()
                    .label(label)
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageRequest::Open(other)))),
            ),
        )
        .child(
            Button::new(SharedString::from(format!("untie-{id}")))
                .ghost()
                .small()
                .icon(IconName::Close)
                .tooltip("Remove this relation")
                .on_click(cx.listener(move |_, _, _, cx| {
                    cx.emit(Write::Unrelate {
                        issue: key,
                        relation: word.clone(),
                        other,
                    });
                })),
        )
        .into_any_element()
}
