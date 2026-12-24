//! The issues this one is tied to, under its description, grouped by how.

use morgan_issues_model::{IssueView, RelationView, Write};
use morgan_ui::button::quiet;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, IconName, Sizable, StyledExt};
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

use crate::column_mark::mark_icon;
use crate::fold::fold_title;
use crate::issue::{Folded, IssuePage, PageRequest};

pub(crate) fn render_relations(
    issue: &IssueView,
    folded: bool,
    cx: &mut Context<IssuePage>,
) -> impl IntoElement + use<> {
    let mut rows = Vec::new();
    let mut group = None;
    for tie in issue.relations.iter().filter(|tie| !tie.child) {
        if group != Some(&tie.name) {
            group = Some(&tie.name);
            let title = muted(tie.name.clone(), cx).font_semibold().pt_1();
            rows.push(title.into_any_element());
        }
        rows.push(row(issue, tie, cx));
    }
    let title = if folded {
        format!(
            "Relations · {}",
            issue.relations.iter().filter(|tie| !tie.child).count()
        )
    } else {
        "Relations".to_owned()
    };
    let add = quiet("add-relation", cx)
        .mt_1()
        .mx_neg_2p5()
        .icon(IconName::Plus)
        .label("Add relation")
        .on_click(cx.listener(|_, _, _, cx| cx.emit(PageRequest::AddRelation)));
    if folded {
        rows.clear();
    }
    let flip = |folded: &mut Folded| folded.relations = !folded.relations;
    div()
        .v_flex()
        .gap_1()
        .pt_2()
        .border_t_1()
        .border_color(cx.theme().border)
        .items_start()
        .child(fold_title("fold-relations", title, folded, flip, cx))
        .children(rows)
        .children((!folded).then_some(add))
}

pub(crate) fn row(
    issue: &IssueView,
    tie: &RelationView,
    cx: &mut Context<IssuePage>,
) -> AnyElement {
    let (key, other, word) = (issue.key, tie.other, tie.id.clone());
    let id = format!("{}-{}", tie.id, other.0);
    let content = div()
        .h_flex()
        .w_full()
        .gap_3()
        .items_center()
        .child(mark_icon(tie.mark))
        .child(div().w_16().child(muted(other.to_string(), cx)))
        .child(div().flex_1().min_w_0().truncate().child(tie.title.clone()))
        .children(tie.archived.then(|| muted("(archived)", cx)));
    div()
        .h_flex()
        .w_full()
        .gap_2()
        .child(
            Button::new(SharedString::from(format!("open-{id}")))
                .ghost()
                .small()
                .flex_1()
                .ml_neg_2()
                .accessibility_label(format!("{other} {}", tie.title))
                .child(content)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageRequest::Open(other)))),
        )
        .child(
            Button::new(SharedString::from(format!("untie-{id}")))
                .ghost()
                .small()
                .icon(IconName::Close)
                .mr_neg_1()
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
