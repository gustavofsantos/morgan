//! Projects. Only the person creates, changes or archives one. A project holds links, not things:
//! repositories (folders), agents (ids) and items (addresses), each possibly in several projects.

use morgan_protocol::{Address, Author, Project, ProjectInit, ProjectPatch, Written};

use crate::items::{all, get, to_value};
use crate::rights::Right;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx};

const NAME_MAX: usize = 80;

impl Core {
    /// The live projects, by name.
    pub fn list_projects(&mut self, ctx: &Ctx) -> Result<Vec<Project>, CoreError> {
        let tx = self.store.begin()?;
        let mut projects = live_projects(tx.as_ref(), &ctx.workspace)?;
        projects.sort_by_key(|project| project.name.to_lowercase());
        Ok(projects)
    }

    pub fn create_project(
        &mut self,
        ctx: &Ctx,
        init: ProjectInit,
    ) -> Result<Written<Project>, CoreError> {
        person_only(ctx)?;
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Any, at, None);
        let id = crate::new_id();
        let project = Project {
            address: Address::project(&id),
            id,
            name: clean_name(&init.name)?,
            description: init.description.unwrap_or_default().trim().to_owned(),
            repositories: Vec::new(),
            agents: Vec::new(),
            items: Vec::new(),
            created_at: at,
            archived_at: None,
        };
        writer.create(project_ref(&project), &to_value(&project))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: project,
            change,
        })
    }

    pub fn update_project(
        &mut self,
        ctx: &Ctx,
        id: &str,
        patch: ProjectPatch,
    ) -> Result<Written<Project>, CoreError> {
        self.rewrite_project(ctx, id, |project| patched(project, patch))
    }

    /// Archives a project. What was linked to it stays as it was; Undo brings it back.
    pub fn archive_project(&mut self, ctx: &Ctx, id: &str) -> Result<Written<Project>, CoreError> {
        let at = self.now();
        self.rewrite_project(ctx, id, |project| {
            Ok(Project {
                archived_at: Some(at),
                ..project
            })
        })
    }

    fn rewrite_project(
        &mut self,
        ctx: &Ctx,
        id: &str,
        change: impl FnOnce(Project) -> Result<Project, CoreError>,
    ) -> Result<Written<Project>, CoreError> {
        person_only(ctx)?;
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Any, at, None);
        let old = live_project(writer.tx.as_ref(), &ctx.workspace, id)?;
        let new = change(old.clone())?;
        writer.update(project_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

fn patched(mut project: Project, patch: ProjectPatch) -> Result<Project, CoreError> {
    if let Some(name) = patch.name {
        project.name = clean_name(&name)?;
    }
    if let Some(description) = patch.description {
        description.trim().clone_into(&mut project.description);
    }
    if let Some(repositories) = patch.repositories {
        project.repositories = links(repositories);
    }
    if let Some(agents) = patch.agents {
        project.agents = links(agents);
    }
    if let Some(items) = patch.items {
        project.items = links(items);
    }
    Ok(project)
}

/// Trimmed, without blanks or repeats, in the order given.
fn links(list: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for each in list {
        let each = each.trim().to_owned();
        if !each.is_empty() && !out.contains(&each) {
            out.push(each);
        }
    }
    out
}

fn clean_name(name: &str) -> Result<String, CoreError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(CoreError::invalid("the project needs a name"));
    }
    Ok(name.chars().take(NAME_MAX).collect())
}

fn project_ref(project: &Project) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Project,
        id: &project.id,
        board: &project.id,
    }
}

fn person_only(ctx: &Ctx) -> Result<(), CoreError> {
    match ctx.author {
        Author::Person => Ok(()),
        Author::Agent { .. } => Err(CoreError::invalid(
            "only the person creates, changes or archives projects",
        )),
    }
}

pub(crate) fn live_projects(tx: &dyn Tx, ws: &str) -> Result<Vec<Project>, CoreError> {
    let projects: Vec<Project> = all(tx, ws, RecordKind::Project, None)?;
    Ok(projects
        .into_iter()
        .filter(|project| project.archived_at.is_none())
        .collect())
}

fn live_project(tx: &dyn Tx, ws: &str, id: &str) -> Result<Project, CoreError> {
    get::<Project>(tx, ws, RecordKind::Project, id)?
        .filter(|project| project.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("Project {id}")))
}
