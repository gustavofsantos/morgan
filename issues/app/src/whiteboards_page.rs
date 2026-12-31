//! The list of whiteboards, each with the projects it is about.

use morgan_issues_model::{ProjectSummary, WhiteboardSummary};
use morgan_ui::button::primary;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, Styled, div};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::list_page::{list_page, thing_row};
use crate::project_mark::mark;
use crate::whiteboard_dialogs::new_whiteboard;

impl Workspace {
    pub(crate) fn render_whiteboards(&self, cx: &mut Context<Self>) -> AnyElement {
        let new = primary("new-whiteboard")
            .label("New whiteboard")
            .on_click(cx.listener(|this, _, window, cx| new_whiteboard(this, window, cx)));
        let rows = self
            .data
            .whiteboards
            .iter()
            .map(|whiteboard| row(whiteboard, &self.data.projects, cx))
            .collect();
        list_page("whiteboards", new, rows, "No whiteboards yet", cx)
    }
}

fn row(
    whiteboard: &WhiteboardSummary,
    projects: &[ProjectSummary],
    cx: &mut Context<Workspace>,
) -> AnyElement {
    let id = whiteboard.id.clone();
    let about = whiteboard.projects.iter().filter_map(|id| {
        let project = projects.iter().find(|project| project.id == *id)?;
        let chip = div()
            .h_flex()
            .items_center()
            .gap_1p5()
            .child(mark(project.color))
            .child(muted(project.name.clone(), cx).text_xs());
        Some(chip)
    });
    let end = div().children(about);
    let row_id = format!("whiteboard-{id}");
    thing_row(row_id, "frame", &whiteboard.name, end, cx)
        .on_click(cx.listener(move |this, _, window, cx| {
            this.open_whiteboard(id.clone(), window, cx);
        }))
        .into_any_element()
}
