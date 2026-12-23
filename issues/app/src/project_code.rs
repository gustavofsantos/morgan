//! The part of a project's page about code: repositories, workspace setup and workspaces.

use morgan_issues_model::{ProjectSetup, ProjectSummary, Repo, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, IconName, Sizable, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::{code_input, field_row, muted, section};

use crate::project_ask::{REPOSITORY, WORKSPACE, ask};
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

    pub(crate) fn render_setup(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        section(
            "Workspace setup",
            "A folder with a checkout of each repository above, for agents to work in.",
            cx,
        )
        .child(field_row(
            "Files to add at the root",
            code_input(self.code.files.input(), cx),
            cx,
        ))
        .child(field_row(
            "Set up after creating",
            code_input(self.code.setup.input(), cx),
            cx,
        ))
        .child(field_row(
            "Start the environment",
            code_input(self.code.up.input(), cx),
            cx,
        ))
        .child(field_row(
            "Stop the environment",
            code_input(self.code.down.input(), cx),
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
            Button::new("new-named-workspace")
                .outline()
                .small()
                .icon(IconName::Plus)
                .label("New workspace")
                .on_click(cx.listener(|_, _, window, cx| ask(WORKSPACE, window, cx)))
        });
        let heading = div()
            .h_flex()
            .justify_between()
            .items_center()
            .child(div().font_semibold().child("Workspaces"))
            .children(new);
        div()
            .v_flex()
            .gap_2()
            .pt_4()
            .border_t_1()
            .border_color(cx.theme().border)
            .child(heading)
            .children(rows)
    }
}

/// The repositories a project's work changes.
pub(crate) fn repositories(
    project: &ProjectSummary,
    cx: &mut Context<ProjectPage>,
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
    let add = Button::new("add-repo")
        .outline()
        .small()
        .icon(IconName::Plus)
        .label("Add repository")
        .on_click(cx.listener(|_, _, window, cx| ask(REPOSITORY, window, cx)));
    section("Repositories", "What the work of this project changes.", cx)
        .children(none)
        .children(rows)
        .child(div().h_flex().child(add))
}

fn repo_row(repo: &Repo, cx: &mut Context<ProjectPage>) -> impl IntoElement + use<> {
    let name = repo.name.clone();
    let removed = name.clone();
    let words = div()
        .v_flex()
        .flex_1()
        .min_w_0()
        .child(div().font_semibold().child(name.clone()))
        .child(div().truncate().child(muted(repo.url.clone(), cx)));
    div()
        .h_flex()
        .gap_2()
        .items_center()
        .py_2()
        .border_b_1()
        .border_color(cx.theme().border)
        .child(words)
        .child(
            Button::new(SharedString::from(format!("remove-repo-{name}")))
                .ghost()
                .small()
                .icon(IconName::Close)
                .tooltip("Remove repository")
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.configure(|setup| setup.repos.retain(|repo| repo.name != removed), cx);
                })),
        )
}
