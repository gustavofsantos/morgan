//! The documents whose text names the open issue, under its description.

use morgan_issues_model::IssueView;
use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{Context, Div, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

use crate::issue::{IssuePage, PageRequest};

/// A document's icon and title, as every row of one starts.
pub(crate) fn document_line(title: &str) -> Div {
    div()
        .h_flex()
        .w_full()
        .gap_3()
        .items_center()
        .child(icon("file-text"))
        .child(div().flex_1().min_w_0().truncate().child(title.to_owned()))
}

/// Nothing at all when no document names it.
pub(crate) fn render_documents_of(
    issue: &IssueView,
    cx: &mut Context<IssuePage>,
) -> Option<impl IntoElement + use<>> {
    let rows: Vec<_> = issue
        .documents
        .iter()
        .map(|document| {
            let id = document.id;
            let content = document_line(&document.title);
            Button::new(SharedString::from(format!("open-{id}")))
                .ghost()
                .small()
                .w_full()
                .accessibility_label(document.title.clone())
                .child(content)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageRequest::OpenDocument(id))))
        })
        .collect();
    (!rows.is_empty()).then(|| {
        div()
            .v_flex()
            .gap_1()
            .pt_4()
            .child(muted("Documents", cx).font_semibold())
            .children(rows)
    })
}
