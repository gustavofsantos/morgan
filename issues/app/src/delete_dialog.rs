//! Asking before an issue is removed for good, and offering to set it aside instead.

use morgan_issues_model::{IssueKey, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{Context, ParentElement, Styled, WeakEntity, Window, div};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::dialog_footer::cancel;
use crate::workspace::Screen;

pub(crate) fn ask_delete(
    workspace: &Workspace,
    issue: IssueKey,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let (title, ties) = described(workspace, issue);
    let owner = cx.weak_entity();
    if workspace
        .data
        .workspaces
        .iter()
        .any(|w| w.issue == Some(issue))
    {
        return ask_held(issue, title, owner, window, cx);
    }
    window.open_dialog(cx, move |dialog, _, cx| {
        let lines = [
            "This cannot be undone.".to_owned(),
            "Its description, comments and history are deleted.".to_owned(),
        ];
        let lines = lines.into_iter().chain(ties.iter().cloned());
        let buttons = div()
            .h_flex()
            .gap_2()
            .pt_3()
            .child(archive_instead(owner.clone(), issue))
            .child(div().flex_1())
            .child(cancel("cancel-delete"))
            .child(delete_button(owner.clone(), issue));
        let body = div()
            .v_flex()
            .text_sm()
            .child(div().pb_2().font_semibold().child(title.clone()))
            .children(lines.map(|line| muted(line, cx)))
            .child(buttons);
        dialog.title(format!("Delete {issue}?")).child(body)
    });
}

/// An issue with a workspace keeps its code checked out: it can only be set aside.
fn ask_held(
    issue: IssueKey,
    title: String,
    owner: WeakEntity<Workspace>,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    window.open_dialog(cx, move |dialog, _, cx| {
        let buttons = div()
            .h_flex()
            .gap_2()
            .pt_3()
            .child(archive_instead(owner.clone(), issue))
            .child(div().flex_1())
            .child(cancel("cancel-delete"));
        let body = div()
            .v_flex()
            .text_sm()
            .child(div().pb_2().font_semibold().child(title.clone()))
            .child(muted("It has a workspace. Remove the workspace first.", cx))
            .child(buttons);
        dialog
            .title(format!("{issue} cannot be deleted yet"))
            .child(body)
    });
}

/// The issue's title, and what happens to what it is tied to.
fn described(workspace: &Workspace, issue: IssueKey) -> (String, Vec<String>) {
    let open = workspace.data.issue.as_ref().filter(|of| of.key == issue);
    if let Some(open) = open {
        let parts = open.relations.iter().filter(|tie| tie.child).count();
        let others = open.relations.len() - parts;
        return (open.title.clone(), ties(others, parts));
    }
    let listed = workspace.data.archived.iter().find(|of| of.key == issue);
    let title = listed.map_or_else(String::new, |card| card.title.clone());
    let unknown = "Its relations are removed. Subtasks stay, as issues of their own.";
    (title, vec![unknown.to_owned()])
}

fn ties(relations: usize, subtasks: usize) -> Vec<String> {
    let relations = match relations {
        0 => None,
        1 => Some("1 relation is removed.".to_owned()),
        n => Some(format!("{n} relations are removed.")),
    };
    let subtasks = match subtasks {
        0 => None,
        1 => Some("Its subtask stays, as an issue of its own.".to_owned()),
        n => Some(format!("Its {n} subtasks stay, as issues of their own.")),
    };
    relations.into_iter().chain(subtasks).collect()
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
        .ghost()
        .child(div().underline().child("Archive instead"))
        .on_click(move |_, window, cx| {
            window.close_dialog(cx);
            drop(owner.update(cx, |this, cx| this.file_away(issue, true, window, cx)));
        })
}
