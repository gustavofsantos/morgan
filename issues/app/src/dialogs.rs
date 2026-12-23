//! Creating things asks for the minimum; the rest is edited where the thing lives.

use morgan_issues_model::{BoardPatch, IssueDraft, Priority, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputState, Textarea, TextareaState};
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled, WeakEntity, Window,
    div,
};

use crate::Workspace;
use crate::priority_picker::priority_picker;
use crate::workspace::Screen;

struct NewIssueForm {
    workspace: WeakEntity<Workspace>,
    board: String,
    title: Entity<InputState>,
    description: Entity<TextareaState>,
    priority: Priority,
}

pub(crate) fn new_issue(workspace: &Workspace, window: &mut Window, cx: &mut Context<Workspace>) {
    let Some(board) = workspace.selected_board.clone() else {
        return;
    };
    if window.has_active_dialog(cx) {
        return;
    }
    let owner = cx.weak_entity();
    let title = cx.new(|cx| InputState::new(window, cx).placeholder("Title"));
    let description = cx.new(|cx| {
        TextareaState::new(window, cx)
            .auto_grow(4, 12)
            .placeholder("Describe it, in Markdown")
    });
    let form = cx.new(|_| NewIssueForm {
        workspace: owner,
        board,
        title: title.clone(),
        description,
        priority: Priority::None,
    });
    window.open_dialog(cx, move |dialog, _, _| {
        dialog.title("New issue").child(form.clone())
    });
    title.update(cx, |title, cx| title.focus(window, cx));
}

impl NewIssueForm {
    fn create(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let title = self.title.read(cx).value().trim().to_owned();
        if title.is_empty() {
            return;
        }
        let draft = IssueDraft {
            board: Some(self.board.clone()),
            title,
            description: self.description.read(cx).value().to_string(),
            priority: self.priority,
        };
        window.close_dialog(cx);
        send(&self.workspace, Write::CreateIssue(draft), window, cx);
    }
}

impl Render for NewIssueForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let form = cx.entity();
        let priority = priority_picker("new-priority", self.priority, move |priority, cx| {
            form.update(cx, |form, cx| {
                form.priority = priority;
                cx.notify();
            });
        });
        div()
            .v_flex()
            .gap_3()
            .child(Input::new(&self.title))
            .child(Textarea::new(&self.description))
            .child(
                div().h_flex().justify_between().child(priority).child(
                    Button::new("create-issue")
                        .primary()
                        .label("Create")
                        .on_click(cx.listener(|this, _, window, cx| this.create(window, cx))),
                ),
            )
    }
}

struct NewBoardForm {
    workspace: WeakEntity<Workspace>,
    name: Entity<InputState>,
}

pub(crate) fn new_board(_: &Workspace, window: &mut Window, cx: &mut Context<Workspace>) {
    let owner = cx.weak_entity();
    let name = cx.new(|cx| InputState::new(window, cx).placeholder("Board name"));
    let form = cx.new(|_| NewBoardForm {
        workspace: owner,
        name: name.clone(),
    });
    window.open_dialog(cx, move |dialog, _, _| {
        dialog.title("New board").child(form.clone())
    });
    name.update(cx, |name, cx| name.focus(window, cx));
}

impl NewBoardForm {
    fn create(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let name = self.name.read(cx).value().trim().to_owned();
        if name.is_empty() {
            return;
        }
        window.close_dialog(cx);
        // Its columns are set up next, on the screen that opens once it exists.
        drop(self.workspace.update(cx, |workspace, _| {
            workspace.screen = Screen::Settings;
            workspace.selected_board = None;
            workspace.opening_new = Some(
                workspace
                    .data
                    .boards
                    .iter()
                    .map(|board| board.id.clone())
                    .collect(),
            );
        }));
        let write = Write::CreateBoard {
            name,
            patch: BoardPatch::default(),
        };
        send(&self.workspace, write, window, cx);
    }
}

impl Render for NewBoardForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div().v_flex().gap_3().child(Input::new(&self.name)).child(
            div().h_flex().justify_end().child(
                Button::new("create-board")
                    .primary()
                    .label("Create board")
                    .on_click(cx.listener(|this, _, window, cx| this.create(window, cx))),
            ),
        )
    }
}

fn send<T>(
    workspace: &WeakEntity<Workspace>,
    write: Write,
    window: &mut Window,
    cx: &mut Context<T>,
) {
    // A form can outlive the window's content only while it closes.
    drop(workspace.update(cx, |workspace, cx| workspace.write(write, window, cx)));
}
