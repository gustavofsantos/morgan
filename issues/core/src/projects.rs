//! What issues are about. The owner makes and removes projects; issues only point at them.

use morgan_issues_model::{Project, ProjectColor, ProjectSetup};

use crate::slug::slug;
use crate::text::{NAME_MAX, required};
use crate::writes::Writing;
use crate::{CoreError, Tx};

/// The project's id, or a refusal saying where to see them.
pub(crate) fn existing(tx: &dyn Tx, id: &str) -> Result<Project, CoreError> {
    tx.projects()?
        .into_iter()
        .find(|project| project.id == id)
        .ok_or_else(|| {
            CoreError::Invalid(format!(
                "there is no project `{id}`; see them with: mi project list"
            ))
        })
}

impl Writing<'_> {
    pub(crate) fn create_project(
        &mut self,
        name: &str,
        color: ProjectColor,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("creates projects")?;
        let name = required("the name", name, NAME_MAX)?;
        let projects = self.tx.projects()?;
        let id = slug(&name, projects.iter().map(|project| project.id.as_str()));
        self.tx.put_project(&Project {
            id: id.clone(),
            name,
            color,
            setup: ProjectSetup::default(),
        })?;
        Ok(format!("Created project {id}"))
    }

    pub(crate) fn edit_project(
        &mut self,
        id: &str,
        name: Option<&str>,
        color: Option<ProjectColor>,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("changes projects")?;
        let mut project = existing(self.tx.as_ref(), id)?;
        if let Some(name) = name {
            project.name = required("the name", name, NAME_MAX)?;
        }
        project.color = color.unwrap_or(project.color);
        self.tx.put_project(&project)?;
        Ok(format!("Saved project {id}"))
    }

    /// Its issues stay, without a project.
    pub(crate) fn remove_project(&mut self, id: &str) -> Result<String, CoreError> {
        self.writer.owner_only("removes projects")?;
        existing(self.tx.as_ref(), id)?;
        if self.tx.workspaces()?.iter().any(|one| one.project == id) {
            return Err(CoreError::Invalid(
                "it has workspaces: remove them first".to_owned(),
            ));
        }
        for mut issue in self.tx.issues()? {
            if issue.project.as_deref() == Some(id) {
                issue.project = None;
                self.tx.put_issue(&issue)?;
            }
        }
        self.forget_project(id)?;
        self.tx.remove_project(id)?;
        Ok(format!("Removed project {id}"))
    }
}
