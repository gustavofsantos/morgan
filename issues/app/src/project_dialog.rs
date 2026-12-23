//! A new project asks for its name and colour.

use morgan_issues_model::{ProjectColor, Write};
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled, WeakEntity, Window,
    div,
};

use crate::Workspace;
use crate::dialogs::{create_button, open_form, send, submit};
use crate::project_mark::color_buttons;

struct NewProjectForm {
    workspace: WeakEntity<Workspace>,
    name: Entity<InputState>,
    color: ProjectColor,
}

pub(crate) fn new_project(window: &mut Window, cx: &mut Context<Workspace>) {
    let owner = cx.weak_entity();
    let name = cx.new(|cx| InputState::new(window, cx).placeholder("Project name"));
    let form = cx.new(|_| NewProjectForm {
        workspace: owner,
        name: name.clone(),
        color: ProjectColor::default(),
    });
    open_form("New project", form, &name, window, cx);
}

impl NewProjectForm {
    fn create(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(name) = submit(&self.name, window, cx) else {
            return;
        };
        let write = Write::CreateProject {
            name,
            color: self.color,
        };
        send(&self.workspace, write, window, cx);
    }
}

impl Render for NewProjectForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let form = cx.entity();
        let colors = color_buttons(self.color, move |color, cx| {
            form.update(cx, |form, cx| {
                form.color = color;
                cx.notify();
            });
        });
        div().v_flex().gap_3().child(Input::new(&self.name)).child(
            div()
                .h_flex()
                .justify_between()
                .child(colors)
                .child(create_button(
                    "create-project",
                    "Create project",
                    cx,
                    Self::create,
                )),
        )
    }
}
