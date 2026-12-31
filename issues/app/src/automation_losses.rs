//! Asking before something of an automation is lost for good: its file, or its comments.

use morgan_issues_model::{Auth, Automation, AutomationOp};
use morgan_ui::button::danger;
use morgan_ui::cooldown::cooled;
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{Context, Div, ParentElement, Styled, WeakEntity, Window, div};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::dialog_footer::{confirm_row, footer};
use crate::dialogs::create_button;

pub(crate) fn ask_delete_automation(
    workspace: &Workspace,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let Some(report) = &workspace.data.automations.open else {
        return;
    };
    let id = report.id.clone();
    let name = report.automation.as_ref().map(|one| one.name.clone());
    let title = format!("Delete {}?", name.unwrap_or_else(|| id.clone()));
    let owner = cx.weak_entity();
    window.open_dialog(cx, move |dialog, window, cx| {
        let (owner, id) = (owner.clone(), id.clone());
        let delete = danger("delete-automation")
            .label("Delete automation")
            .on_click(move |_, window, cx| {
                window.close_dialog(cx);
                let op = AutomationOp::Remove {
                    auth: Auth::Owner,
                    id: id.clone(),
                };
                // The window can be gone only while it closes.
                drop(owner.update(cx, |this, cx| this.automate(op, window, cx)));
            });
        let delete = cooled(delete, "cool-delete-automation", window, cx);
        let body = div()
            .v_flex()
            .text_sm()
            .child(muted("Its file is deleted. This cannot be undone.", cx))
            .child(confirm_row("cancel-delete-automation", delete, cx));
        dialog.title(title.clone()).child(body)
    });
}

/// Writing the file again keeps what it says and not its comments, so the first time is asked.
pub(crate) fn ask_to_lose_comments(
    workspace_seen: Option<Automation>,
    automation: Automation,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let owner = cx.weak_entity();
    let seen = workspace_seen;
    window.open_dialog(cx, move |dialog, window, cx| {
        let (owner, automation, seen) = (owner.clone(), automation.clone(), seen.clone());
        let save = danger("lose-comments")
            .label("Save and remove comments")
            .on_click(move |_, window, cx| {
                window.close_dialog(cx);
                // The window can be gone only while it closes.
                drop(owner.update(cx, |this, cx| {
                    if this.open_built() != seen {
                        let said = "The file changed meanwhile. Nothing was saved";
                        window.push_notification(Notification::warning(said), cx);
                        return;
                    }
                    this.change_agreed(automation.clone(), window, cx);
                }));
            });
        let save = cooled(save, "cool-comments", window, cx);
        let body = div()
            .v_flex()
            .text_sm()
            .child(muted(
                "Saving here rewrites its file without the comments.",
                cx,
            ))
            .child(confirm_row("keep-comments", save, cx));
        dialog.title("Remove the comments in the file?").child(body)
    });
}

/// The end of a form that saves. Where saving removes the file's comments it says so, and waits a
/// moment before it can be pressed. What was typed stays in the form either way.
pub(crate) fn keep_footer<T: 'static>(
    warns: bool,
    (id, label): (&'static str, &'static str),
    keep: fn(&mut T, &mut Window, &mut Context<T>),
    window: &mut Window,
    cx: &mut Context<T>,
) -> Div {
    if !warns {
        let keep = create_button(id, label, cx, keep);
        return footer(keep, cx);
    }
    let save = danger(id)
        .label("Save and remove comments")
        .on_click(cx.listener(move |this, _, window, cx| keep(this, window, cx)));
    let save = cooled(save, "cool-comments", window, cx);
    div()
        .v_flex()
        .text_sm()
        .child(muted(
            "Saving here rewrites its file without the comments.",
            cx,
        ))
        .child(footer(save, cx))
}

/// Whether the form must say first that saving removes comments, which the file gained since the
/// form opened. It then does, and nothing is saved yet.
pub(crate) fn warns_first<T: 'static>(
    workspace: &WeakEntity<Workspace>,
    warns: &mut bool,
    cx: &mut Context<T>,
) -> bool {
    let workspace = workspace.upgrade();
    let loses = workspace.is_some_and(|one| one.read(cx).loses_comments());
    if !loses || *warns {
        return false;
    }
    *warns = true;
    cx.notify();
    true
}
