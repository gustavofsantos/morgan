//! A project's settings: its name, its colour, its code, and removing it.

use morgan_issues_model::{ProjectSummary, Workspace as Checkout, WorkspaceOp, Write};
use morgan_ui::field::{Field, line};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, EventEmitter, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Subscription, Window, div,
};
use morgan_ui::layout::{field_row, muted};

use crate::code_fields::CodeFields;
use crate::project_mark::color_buttons;

pub(crate) struct ProjectPage {
    pub(crate) project: Option<ProjectSummary>,
    pub(crate) code: CodeFields,
    pub(crate) workspaces: Vec<Checkout>,
    name: Field<InputState>,
    removing: bool,
    _subscription: Subscription,
}

impl EventEmitter<Write> for ProjectPage {}
impl EventEmitter<WorkspaceOp> for ProjectPage {}

impl ProjectPage {
    pub(crate) fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let name = line("Project name", window, cx);
        let subscription = name.on_commit(window, cx, |this, _, cx| this.save(cx));
        Self {
            project: None,
            code: CodeFields::new(window, cx),
            workspaces: Vec::new(),
            name,
            removing: false,
            _subscription: subscription,
        }
    }

    pub(crate) fn load(
        &mut self,
        project: ProjectSummary,
        workspaces: &[Checkout],
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let same = self.project.as_ref().is_some_and(|p| p.id == project.id);
        self.code.load(&project.setup, !same, window, cx);
        self.workspaces = workspaces
            .iter()
            .filter(|checkout| checkout.project == project.id)
            .cloned()
            .collect();
        if same {
            self.name.load(&project.name, window, cx);
        } else {
            self.name.reset(&project.name, window, cx);
            self.removing = false;
        }
        self.project = Some(project);
        cx.notify();
    }

    /// Saves what was typed and not yet saved.
    pub(crate) fn save(&mut self, cx: &mut Context<Self>) {
        let Some(project) = &self.project else {
            return;
        };
        if let Some(name) = self.name.edited(cx) {
            cx.emit(Write::EditProject {
                project: project.id.clone(),
                name: Some(name),
                color: None,
            });
        }
        self.configure(|_| {}, cx);
    }

    fn render_removal(&self, project: &ProjectSummary, cx: &mut Context<Self>) -> AnyElement {
        let row = div().h_flex().justify_end().items_center().gap_2();
        if !self.removing {
            return row
                .child(
                    Button::new("remove-project")
                        .ghost()
                        .small()
                        .text_color(cx.theme().danger)
                        .label("Remove project…")
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.removing = true;
                            cx.notify();
                        })),
                )
                .into_any_element();
        }
        let id = project.id.clone();
        row.child(muted("Its issues stay, without a project.", cx))
            .child(
                Button::new("remove-project-now")
                    .danger()
                    .small()
                    .label(format!("Remove {}", project.name))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.removing = false;
                        cx.emit(Write::RemoveProject(id.clone()));
                    })),
            )
            .child(
                Button::new("keep-project")
                    .small()
                    .label("Cancel")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.removing = false;
                        cx.notify();
                    })),
            )
            .into_any_element()
    }
}

impl Render for ProjectPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(project) = self.project.clone() else {
            return div().flex_1().into_any_element();
        };
        let (id, page) = (project.id.clone(), cx.entity());
        let colors = color_buttons(project.color, move |color, cx| {
            let write = Write::EditProject {
                project: id.clone(),
                name: None,
                color: Some(color),
            };
            page.update(cx, |_, cx| cx.emit(write));
        });
        let content = div()
            .v_flex()
            .w_full()
            .max_w_128()
            .gap_6()
            .p_6()
            .child(field_row("Name", Input::new(self.name.input()), cx))
            .child(field_row("Color", colors, cx))
            .child(self.render_repos(&project, cx))
            .child(self.render_setup(cx))
            .child(self.render_workspaces(&project, cx))
            .child(self.render_removal(&project, cx));
        div()
            .id("project")
            .h_flex()
            .items_start()
            .justify_center()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .child(content)
            .into_any_element()
    }
}
