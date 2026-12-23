//! The workspaces of the open issue, when its project has code.

use morgan_issues_model::{IssueView, WorkspaceOp};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{Context, Div, ParentElement, Styled, div};
use morgan_ui::layout::muted;

use crate::issue::IssuePage;
use crate::workspace_rows::workspace_row;

/// Nothing for an issue with no code to check out.
pub(crate) fn issue_workspaces(
    page: &IssuePage,
    issue: &IssueView,
    cx: &mut Context<IssuePage>,
) -> Option<Div> {
    let project = page
        .projects
        .iter()
        .find(|project| Some(&project.id) == issue.project.as_ref())?;
    if project.setup.repos.is_empty() && page.workspaces.is_empty() {
        return None;
    }
    let runs = !project.setup.up.is_empty();
    let rows: Vec<_> = page
        .workspaces
        .iter()
        .map(|checkout| workspace_row(checkout, runs, cx))
        .collect();
    let key = issue.key;
    let new = rows.is_empty().then(|| {
        let button = Button::new("new-workspace")
            .small()
            .label("New workspace")
            .on_click(cx.listener(move |_, _, _, cx| {
                cx.emit(WorkspaceOp::Create {
                    project: None,
                    issue: Some(key),
                    name: None,
                });
            }));
        div().h_flex().child(button)
    });
    Some(
        div()
            .v_flex()
            .gap_2()
            .child(muted("Workspace", cx))
            .children(rows)
            .children(new),
    )
}
