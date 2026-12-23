//! The part of a project's page about code: repositories, workspace setup and workspaces.

use morgan_issues_model::{ProjectSetup, ProjectSummary, Repo, WorkspaceOp, Write};
use morgan_ui::field::Field;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, Window, div};
use morgan_ui::layout::{field_row, muted, section};

use crate::project_page::ProjectPage;
use crate::workspace_rows::workspace_row;

impl ProjectPage {
    /// Saves the project's setup as typed, with one more change.
    pub(crate) fn configure(
        &mut self,
        more: impl FnOnce(&mut ProjectSetup),
        cx: &mut Context<Self>,
    ) {
        let Some(project) = &self.project else {
            return;
        };
        let mut setup = self.code.typed(&project.setup, cx);
        more(&mut setup);
        if setup != project.setup {
            cx.emit(Write::ConfigureProject {
                project: project.id.clone(),
                setup,
            });
        }
    }

    fn add_repo(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let url = self.code.repo.input().read(cx).value().trim().to_owned();
        // With nothing typed, the button puts the cursor where to type.
        if url.is_empty() {
            focus(&self.code.repo, window, cx);
            return;
        }
        self.code.repo.reset("", window, cx);
        let repo = Repo {
            name: String::new(),
            url,
        };
        self.configure(|setup| setup.repos.push(repo), cx);
    }

    fn new_workspace(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let name = self.code.workspace.input().read(cx).value();
        let name = name.trim().to_owned();
        if name.is_empty() {
            focus(&self.code.workspace, window, cx);
            return;
        }
        let Some(project) = &self.project else {
            return;
        };
        let op = WorkspaceOp::Create {
            project: Some(project.id.clone()),
            issue: None,
            name: Some(name),
        };
        self.code.workspace.reset("", window, cx);
        cx.emit(op);
    }

    pub(crate) fn render_repos(
        &self,
        project: &ProjectSummary,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let rows: Vec<_> = project
            .setup
            .repos
            .iter()
            .map(|repo| repo_row(repo, cx))
            .collect();
        let none = rows
            .is_empty()
            .then(|| muted("No repositories. Issues here are work with no code.", cx));
        let add = div()
            .h_flex()
            .gap_2()
            .child(div().flex_1().child(Input::new(self.code.repo.input())))
            .child(
                Button::new("add-repo")
                    .label("Add repository")
                    .on_click(cx.listener(|this, _, window, cx| this.add_repo(window, cx))),
            );
        section("Repositories", "What the work of this project changes.", cx)
            .children(none)
            .children(rows)
            .child(add)
    }

    pub(crate) fn render_setup(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        section(
            "Workspace setup",
            "Commands run at the root of each workspace.",
            cx,
        )
        .child(field_row(
            "Files to add at the root",
            Input::new(self.code.files.input()),
            cx,
        ))
        .child(field_row(
            "Set up after creating",
            Input::new(self.code.setup.input()),
            cx,
        ))
        .child(field_row(
            "Start the environment",
            Input::new(self.code.up.input()),
            cx,
        ))
        .child(field_row(
            "Stop the environment",
            Input::new(self.code.down.input()),
            cx,
        ))
    }

    pub(crate) fn render_workspaces(
        &self,
        project: &ProjectSummary,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let runs = !project.setup.up.is_empty();
        let rows: Vec<_> = self
            .workspaces
            .iter()
            .map(|checkout| workspace_row(checkout, runs, cx))
            .collect();
        let new = (!project.setup.repos.is_empty()).then(|| {
            div()
                .h_flex()
                .gap_2()
                .child(
                    div()
                        .flex_1()
                        .child(Input::new(self.code.workspace.input())),
                )
                .child(
                    Button::new("new-named-workspace")
                        .label("New workspace")
                        .on_click(
                            cx.listener(|this, _, window, cx| this.new_workspace(window, cx)),
                        ),
                )
        });
        section(
            "Workspaces",
            "An issue’s page makes one for that issue.",
            cx,
        )
        .children(rows)
        .children(new)
    }
}

fn focus(field: &Field<InputState>, window: &mut Window, cx: &mut Context<ProjectPage>) {
    let input = field.input().clone();
    input.update(cx, |input, cx| input.focus(window, cx));
}

fn repo_row(repo: &Repo, cx: &mut Context<ProjectPage>) -> impl IntoElement + use<> {
    let name = repo.name.clone();
    let removed = name.clone();
    div()
        .h_flex()
        .gap_2()
        .items_center()
        .child(div().font_semibold().child(name.clone()))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .child(muted(repo.url.clone(), cx)),
        )
        .child(
            Button::new(SharedString::from(format!("remove-repo-{name}")))
                .ghost()
                .xsmall()
                .label("Remove")
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.configure(|setup| setup.repos.retain(|repo| repo.name != removed), cx);
                })),
        )
}
