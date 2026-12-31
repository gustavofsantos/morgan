//! The list of whiteboards, each with the projects it is about.

use morgan_issues_model::{ProjectSummary, WhiteboardSummary};
use morgan_ui::button::primary;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::{muted, page};

use crate::Workspace;
use crate::project_mark::project_name;
use crate::whiteboard_dialogs::new_whiteboard;

impl Workspace {
    pub(crate) fn render_whiteboards(&self, cx: &mut Context<Self>) -> AnyElement {
        let new = primary("new-whiteboard")
            .label("New whiteboard…")
            .on_click(cx.listener(|this, _, window, cx| new_whiteboard(this, window, cx)));
        let heading = div()
            .h_flex()
            .items_center()
            .justify_between()
            .child(div().text_2xl().font_semibold().child("Whiteboards"))
            .child(new);
        let rows: Vec<_> = self
            .data
            .whiteboards
            .iter()
            .map(|whiteboard| row(whiteboard, &self.data.projects, cx))
            .collect();
        let empty = rows.is_empty().then(|| muted("No whiteboards yet.", cx));
        let list = div().v_flex().gap_1().children(rows).children(empty);
        page("whiteboards", div().child(heading).child(list))
    }
}

fn row(
    whiteboard: &WhiteboardSummary,
    projects: &[ProjectSummary],
    cx: &mut Context<Workspace>,
) -> impl IntoElement + use<> {
    let id = whiteboard.id.clone();
    let about = whiteboard.projects.iter();
    let about = about.map(|project| project_name(Some(project), projects).into_any_element());
    let content = div()
        .h_flex()
        .w_full()
        .items_center()
        .gap_3()
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .child(whiteboard.name.clone()),
        )
        .children(about);
    Button::new(SharedString::from(format!("whiteboard-{id}")))
        .ghost()
        .large()
        .w_full()
        .accessibility_label(whiteboard.name.clone())
        .child(content)
        .on_click(cx.listener(move |this, _, window, cx| {
            this.open_whiteboard(id.clone(), window, cx);
        }))
}
