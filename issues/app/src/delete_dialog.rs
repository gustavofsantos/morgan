//! Asking before an issue is removed for good, and offering to set it aside instead.

use morgan_issues_model::{IssueKey, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{Context, ParentElement, Styled, WeakEntity, Window, div};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::dialog_footer::footer;
use crate::workspace::Screen;

pub(crate) fn ask_delete(
    workspace: &Workspace,
    issue: IssueKey,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let (title, ties) = described(workspace, issue);
    let owner = cx.weak_entity();
    window.open_dialog(cx, move |dialog, _, cx| {
        let lines = [
            "This cannot be undone.".to_owned(),
            "Its description, comments and history are deleted.".to_owned(),
            ties.clone(),
        ];
        let delete = delete_button(owner.clone(), issue);
        let body = div()
            .v_flex()
            .gap_1()
            .child(div().font_semibold().child(title.clone()))
            .children(lines.into_iter().map(|line| muted(line, cx)))
            .child(div().h_flex().child(archive_instead(owner.clone(), issue)))
            .child(footer(delete, cx));
        dialog.title(format!("Delete {issue}?")).child(body)
    });
}

/// The issue's title, and what happens to what it is tied to.
fn described(workspace: &Workspace, issue: IssueKey) -> (String, String) {
    let open = workspace.data.issue.as_ref().filter(|of| of.key == issue);
    if let Some(open) = open {
        let parts = open.relations.iter().filter(|tie| tie.child).count();
        let ties = format!(
            "Relations removed: {}. Subtasks that stay, as issues of their own: {parts}.",
            open.relations.len()
        );
        return (open.title.clone(), ties);
    }
    let listed = workspace.data.archived.iter().find(|of| of.key == issue);
    let title = listed.map_or_else(String::new, |card| card.title.clone());
    let ties = "Its relations are removed. Subtasks stay, as issues of their own.";
    (title, ties.to_owned())
}

fn delete_button(owner: WeakEntity<Workspace>, issue: IssueKey) -> Button {
    Button::new("delete-issue")
        .danger()
        .label("Delete issue")
        .on_click(move |_, window, cx| {
            window.close_dialog(cx);
            // The window can be gone only while it closes.
            drop(owner.update(cx, |this, cx| {
                this.write(Write::DeleteIssue(issue), window, cx);
                if this.screen == Screen::Issue(issue) {
                    this.open(Screen::Board, window, cx);
                }
            }));
        })
}

fn archive_instead(owner: WeakEntity<Workspace>, issue: IssueKey) -> Button {
    Button::new("archive-instead")
        .link()
        .label("Archive instead")
        .on_click(move |_, window, cx| {
            window.close_dialog(cx);
            drop(owner.update(cx, |this, cx| this.file_away(issue, true, window, cx)));
        })
}
