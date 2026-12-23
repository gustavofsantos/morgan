//! What is typed about a project's code.

use morgan_issues_model::ProjectSetup;
use morgan_ui::field::{Field, line};
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::{Context, Window};

use crate::project_page::ProjectPage;

/// What is typed about a project's code.
pub(crate) struct CodeFields {
    pub(crate) repo: Field<InputState>,
    pub(crate) files: Field<InputState>,
    pub(crate) setup: Field<InputState>,
    pub(crate) up: Field<InputState>,
    pub(crate) down: Field<InputState>,
    pub(crate) workspace: Field<InputState>,
}

impl CodeFields {
    pub(crate) fn new(window: &mut Window, cx: &mut Context<ProjectPage>) -> Self {
        let fields = Self {
            repo: line("owner/name or a git address", window, cx),
            files: line("A folder, such as ~/project-files", window, cx),
            setup: line("Command", window, cx),
            up: line("Command that returns once started", window, cx),
            down: line("Command", window, cx),
            workspace: line("Workspace name", window, cx),
        };
        for field in [&fields.files, &fields.setup, &fields.up, &fields.down] {
            field
                .on_commit(window, cx, |this, _, cx| this.save(cx))
                .detach();
        }
        fields
    }

    pub(crate) fn load(
        &mut self,
        setup: &ProjectSetup,
        another: bool,
        window: &mut Window,
        cx: &mut Context<ProjectPage>,
    ) {
        if another {
            self.repo.reset("", window, cx);
            self.workspace.reset("", window, cx);
        }
        for (field, value) in [
            (&mut self.files, &setup.files),
            (&mut self.setup, &setup.setup),
            (&mut self.up, &setup.up),
            (&mut self.down, &setup.down),
        ] {
            if another {
                field.reset(value, window, cx);
            } else {
                field.load(value, window, cx);
            }
        }
    }

    /// The setup with the fields as typed.
    pub(crate) fn typed(&self, stored: &ProjectSetup, cx: &Context<ProjectPage>) -> ProjectSetup {
        let typed = |field: &Field<InputState>| field.input().read(cx).value().trim().to_owned();
        ProjectSetup {
            repos: stored.repos.clone(),
            files: typed(&self.files),
            setup: typed(&self.setup),
            up: typed(&self.up),
            down: typed(&self.down),
        }
    }
}
