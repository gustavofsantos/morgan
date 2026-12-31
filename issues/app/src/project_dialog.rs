//! A new project asks for its name and colour.

use morgan_issues_model::{ProjectColor, Write};
use morgan_ui::kit::component::ActiveTheme;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled, WeakEntity, Window,
    div,
};
use morgan_ui::layout::title_input;

use crate::Workspace;
use crate::dialog_footer::footer;
use crate::dialogs::{Enter, create_button, open_form, send, submit};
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
    open_form(None, form, &name, window, cx);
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

impl Enter for NewProjectForm {
    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.create(window, cx);
    }
}

impl Render for NewProjectForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let form = cx.entity();
        let colors = color_buttons(self.color, cx.theme().ring, move |color, cx| {
            form.update(cx, |form, cx| {
                form.color = color;
                cx.notify();
            });
        });
        let create = create_button("create-project", "Create project", cx, Self::create);
        div()
            .v_flex()
            .gap_3()
            .child(div().pr_6().child(title_input(&self.name)))
            .child(colors)
            .child(footer(create, cx))
    }
}
