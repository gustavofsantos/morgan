//! Creating, renaming and deleting a whiteboard. Only the owner does these.

use morgan_issues_model::{WhiteboardWrite, Write};
use morgan_ui::button::danger;
use morgan_ui::cooldown::cooled;
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled, WeakEntity, Window,
    div,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::dialog_footer::cancel;
use crate::dialogs::{Enter, create_button, one_field, open_form, send, submit};
use crate::workspace::Screen;

struct NameForm {
    workspace: WeakEntity<Workspace>,
    /// The whiteboard being renamed; none while one is being made.
    whiteboard: Option<String>,
    name: Entity<InputState>,
}

pub(crate) fn new_whiteboard(_: &Workspace, window: &mut Window, cx: &mut Context<Workspace>) {
    ask_name(None, String::new(), window, cx);
}

pub(crate) fn rename_whiteboard(
    workspace: &Workspace,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    if let Some(open) = &workspace.data.whiteboard {
        ask_name(Some(open.id.clone()), open.name.clone(), window, cx);
    }
}

fn ask_name(
    whiteboard: Option<String>,
    was: String,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let owner = cx.weak_entity();
    let name = cx.new(|cx| {
        InputState::new(window, cx)
            .placeholder("Whiteboard name")
            .default_value(was)
    });
    let title = if whiteboard.is_some() {
        "Rename whiteboard"
    } else {
        "New whiteboard"
    };
    let form = cx.new(|_| NameForm {
        workspace: owner,
        whiteboard,
        name: name.clone(),
    });
    open_form(Some(title), form, &name, window, cx);
}

impl NameForm {
    fn keep(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(name) = submit(&self.name, window, cx) else {
            return;
        };
        let write = if let Some(whiteboard) = self.whiteboard.clone() {
            WhiteboardWrite::Edit {
                whiteboard,
                name: Some(name),
                projects: None,
            }
        } else {
            // It opens once a read shows it.
            drop(self.workspace.update(cx, |workspace, _| {
                let known = workspace.data.whiteboards.iter();
                workspace.opening_whiteboard = Some(known.map(|one| one.id.clone()).collect());
            }));
            WhiteboardWrite::Create { name }
        };
        send(&self.workspace, Write::Whiteboard(write), window, cx);
    }
}

impl Enter for NameForm {
    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.keep(window, cx);
    }
}

impl Render for NameForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (id, label) = if self.whiteboard.is_some() {
            ("rename-whiteboard", "Rename")
        } else {
            ("create-whiteboard", "Create whiteboard")
        };
        let button = create_button(id, label, cx, Self::keep);
        one_field(&self.name, button, cx)
    }
}

pub(crate) fn ask_delete_whiteboard(
    workspace: &Workspace,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let Some(open) = &workspace.data.whiteboard else {
        return;
    };
    let (id, name) = (open.id.clone(), open.name.clone());
    let owner = cx.weak_entity();
    window.open_dialog(cx, move |dialog, window, cx| {
        let (owner, id) = (owner.clone(), id.clone());
        let delete = danger("delete-whiteboard")
            .label("Delete whiteboard")
            .on_click(move |_, window, cx| {
                window.close_dialog(cx);
                let write = Write::Whiteboard(WhiteboardWrite::Remove(id.clone()));
                // The window can be gone only while it closes.
                drop(owner.update(cx, |this, cx| {
                    this.write(write, window, cx);
                    this.open(Screen::Whiteboards, window, cx);
                }));
            });
        let buttons = div()
            .h_flex()
            .justify_end()
            .gap_2()
            .pt_3()
            .child(cancel("cancel-delete", cx))
            .child(cooled(delete, "cool-delete", window, cx));
        let body = div()
            .v_flex()
            .text_sm()
            .child(muted(
                "Everything on it is deleted. This cannot be undone.",
                cx,
            ))
            .child(buttons);
        dialog.title(format!("Delete “{name}”?")).child(body)
    });
}
