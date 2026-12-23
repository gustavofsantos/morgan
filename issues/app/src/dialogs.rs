//! Creating things asks for the minimum; the rest is edited where the thing lives.

use morgan_issues_model::{BoardPatch, IssueDraft, Priority, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputState, Textarea, TextareaState};
use morgan_ui::kit::component::{Sizable, StyledExt, WindowExt};
use morgan_ui::kit::{
    AppContext, Context, Div, Entity, IntoElement, ParentElement, Render, Styled, WeakEntity,
    Window, div,
};
use morgan_ui::layout::{muted, title_input};

use crate::Workspace;
use crate::dialog_footer::footer;
use crate::priority_picker::priority_picker;
use crate::project_mark::{project_name, project_picker};
use crate::text::priority_name;
use crate::workspace::Screen;

struct NewIssueForm {
    workspace: WeakEntity<Workspace>,
    board: String,
    title: Entity<InputState>,
    description: Entity<TextareaState>,
    priority: Priority,
    project: String,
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
            .auto_grow(3, 12)
            .placeholder("Describe it, in Markdown")
    });
    let form = cx.new(|_| NewIssueForm {
        workspace: owner,
        board,
        title: title.clone(),
        description,
        priority: Priority::None,
        project: String::new(),
    });
    open_form(None, form, &title, window, cx);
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
            project: Some(self.project.clone()),
            parent: None,
        };
        window.close_dialog(cx);
        send(&self.workspace, Write::CreateIssue(draft), window, cx);
    }
}

impl Render for NewIssueForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let form = cx.entity();
        let urgency = chip("new-priority").label(priority_name(self.priority));
        let priority = priority_picker(urgency, self.priority, move |priority, cx| {
            form.update(cx, |form, cx| {
                form.priority = priority;
                cx.notify();
            });
        });
        let projects = self.workspace.upgrade().map_or_else(Vec::new, |workspace| {
            workspace.read(cx).data.projects.clone()
        });
        let form = cx.entity();
        let named = project_name(Some(&self.project), &projects);
        let project = project_picker(
            chip("new-project-of").label(named),
            &self.project,
            &projects,
            move |project, cx| {
                form.update(cx, |form, cx| {
                    form.project = project;
                    cx.notify();
                });
            },
        );
        let create = create_button("create-issue", "Create", cx, Self::create);
        div()
            .v_flex()
            .gap_3()
            .child(div().pr_6().child(title_input(&self.title)))
            .child(
                div()
                    .mx_neg_3()
                    .child(Textarea::new(&self.description).appearance(false)),
            )
            .child(div().h_flex().gap_2().child(priority).child(project))
            .child(footer(create, cx))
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
    open_form(None, form, &name, window, cx);
}

impl NewBoardForm {
    fn create(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(name) = submit(&self.name, window, cx) else {
            return;
        };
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
        let create = create_button("create-board", "Create board", cx, Self::create);
        div()
            .v_flex()
            .gap_3()
            .child(div().pr_6().child(title_input(&self.name)))
            .child(muted("You set up its columns next.", cx))
            .child(footer(create, cx))
    }
}

/// What a dialog holds when it asks for one line.
pub(crate) fn one_field(input: &Entity<InputState>, button: Button) -> Div {
    div()
        .v_flex()
        .gap_3()
        .child(Input::new(input))
        .child(div().h_flex().justify_end().child(button))
}

/// Asks the window to make a write, from a form in a dialog.
pub(crate) fn send<T>(
    workspace: &WeakEntity<Workspace>,
    write: Write,
    window: &mut Window,
    cx: &mut Context<T>,
) {
    // A form can outlive the window's content only while it closes.
    drop(workspace.update(cx, |workspace, cx| workspace.write(write, window, cx)));
}

/// The primary button of a creating dialog.
pub(crate) fn create_button<T: 'static>(
    id: &'static str,
    label: &'static str,
    cx: &mut Context<T>,
    create: fn(&mut T, &mut Window, &mut Context<T>),
) -> Button {
    Button::new(id)
        .primary()
        .label(label)
        .on_click(cx.listener(move |this, _, window, cx| create(this, window, cx)))
}

/// Opens a dialog holding the form, with the cursor in its first field.
pub(crate) fn open_form<F: Render, T>(
    title: Option<&'static str>,
    form: Entity<F>,
    first: &Entity<InputState>,
    window: &mut Window,
    cx: &mut Context<T>,
) {
    window.open_dialog(cx, move |dialog, _, _| {
        let dialog = match title {
            Some(title) => dialog.title(title),
            None => dialog,
        };
        // The form ends in its own shaded band, flush with the bottom.
        dialog.pb_0().child(form.clone())
    });
    first.update(cx, |first, cx| first.focus(window, cx));
}

/// Closes the dialog and gives the name typed in it; with none, the dialog stays.
pub(crate) fn submit<T>(
    name: &Entity<InputState>,
    window: &mut Window,
    cx: &mut Context<T>,
) -> Option<String> {
    let name = name.read(cx).value().trim().to_owned();
    if name.is_empty() {
        return None;
    }
    window.close_dialog(cx);
    Some(name)
}

/// A choice made while creating, as a small button.
pub(crate) fn chip(id: &'static str) -> Button {
    Button::new(id).outline().small()
}
