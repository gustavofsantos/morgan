//! What the owner sets up for code: a project's repositories and scripts, and where code is kept.

use std::collections::HashSet;

use morgan_issues_model::{ProjectSetup, Repo, Settings};

use crate::CoreError;
use crate::projects::existing;
use crate::slug::slug;
use crate::text::{BODY_MAX, optional, required};
use crate::writes::Writing;

impl Writing<'_> {
    pub(crate) fn configure_project(
        &mut self,
        id: &str,
        setup: &ProjectSetup,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("sets up repositories")?;
        let mut project = existing(self.tx.as_ref(), id)?;
        project.setup = ProjectSetup {
            repos: repos(&setup.repos)?,
            files: optional("the folder", &setup.files, BODY_MAX)?,
            setup: optional("the setup command", &setup.setup, BODY_MAX)?,
            up: optional("the start command", &setup.up, BODY_MAX)?,
            down: optional("the stop command", &setup.down, BODY_MAX)?,
        };
        self.tx.put_project(&project)?;
        Ok(format!("Saved project {id}"))
    }

    pub(crate) fn save_settings(&mut self, settings: &Settings) -> Result<String, CoreError> {
        self.writer.owner_only("changes settings")?;
        let saved = Settings {
            clone_dir: required("the clone folder", &settings.clone_dir, BODY_MAX)?,
            workspace_dir: required("the workspace folder", &settings.workspace_dir, BODY_MAX)?,
            branch: branch(&settings.branch)?,
            ..settings.clone()
        };
        self.tx.put_settings(&saved)?;
        Ok("Saved settings".to_owned())
    }
}

/// Names each repository after the end of its address, apart from one another.
fn repos(given: &[Repo]) -> Result<Vec<Repo>, CoreError> {
    let mut taken = HashSet::new();
    let mut named = Vec::new();
    for repo in given {
        let url = argument("a repository", &repo.url)?;
        let end = url.trim_end_matches('/').rsplit(['/', ':']).next();
        let end = end.unwrap_or_default().trim_end_matches(".git");
        let name = slug(end, taken.iter().map(String::as_str));
        taken.insert(name.clone());
        named.push(Repo { name, url });
    }
    Ok(named)
}

fn branch(template: &str) -> Result<String, CoreError> {
    let template = argument("the branch name", template)?;
    if !template.contains("{workspace}") || template.contains(char::is_whitespace) {
        return Err(CoreError::Invalid(
            "the branch name needs {workspace} and no spaces".to_owned(),
        ));
    }
    Ok(template)
}

/// Text that becomes an argument of git: it must not pass for an option.
fn argument(what: &str, text: &str) -> Result<String, CoreError> {
    let text = required(what, text, BODY_MAX)?;
    if text.starts_with('-') {
        return Err(CoreError::Invalid(format!("{what} cannot start with `-`")));
    }
    Ok(text)
}
