//! Whiteboards: making them, naming them and saying which projects they are about. That is the
//! owner's; what is on one is in `whiteboard_items.rs`.

use morgan_issues_model::{Whiteboard, WhiteboardSummary, WhiteboardWrite};

use crate::slug::slug;
use crate::text::{TITLE_MAX, required};
use crate::writes::Writing;
use crate::{CoreError, Tx};

pub(crate) fn find(tx: &dyn Tx, id: &str) -> Result<Whiteboard, CoreError> {
    tx.whiteboards()?
        .into_iter()
        .find(|whiteboard| whiteboard.id == id)
        .ok_or_else(|| CoreError::NoWhiteboard(id.to_owned()))
}

pub(crate) fn summaries(tx: &dyn Tx) -> Result<Vec<WhiteboardSummary>, CoreError> {
    Ok(tx
        .whiteboards()?
        .into_iter()
        .map(|whiteboard| WhiteboardSummary {
            id: whiteboard.id,
            name: whiteboard.name,
            projects: whiteboard.projects,
        })
        .collect())
}

impl Writing<'_> {
    pub(crate) fn whiteboard(&mut self, write: WhiteboardWrite) -> Result<String, CoreError> {
        match write {
            WhiteboardWrite::Create { name } => self.create_whiteboard(&name),
            WhiteboardWrite::Edit {
                whiteboard,
                name,
                projects,
            } => self.edit_whiteboard(&whiteboard, name.as_deref(), projects),
            WhiteboardWrite::Remove(id) => self.remove_whiteboard(&id),
            WhiteboardWrite::AddItem { whiteboard, item } => self.add_item(&whiteboard, &item),
            WhiteboardWrite::EditItem {
                whiteboard,
                item,
                patch,
            } => self.edit_item(&whiteboard, &item, &patch),
            WhiteboardWrite::RemoveItem { whiteboard, item } => {
                self.remove_item(&whiteboard, &item)
            }
            WhiteboardWrite::RestoreItem {
                whiteboard,
                item,
                links,
            } => self.restore_item(&whiteboard, item, links),
            WhiteboardWrite::Connect {
                whiteboard,
                from,
                to,
            } => self.connect(&whiteboard, &from, &to),
            WhiteboardWrite::Disconnect {
                whiteboard,
                from,
                to,
            } => self.disconnect(&whiteboard, &from, &to),
        }
    }

    fn create_whiteboard(&mut self, name: &str) -> Result<String, CoreError> {
        self.writer.owner_only("creates whiteboards")?;
        let name = required("the name", name, TITLE_MAX)?;
        let all = self.tx.whiteboards()?;
        let id = slug(&name, all.iter().map(|one| one.id.as_str()));
        self.tx.put_whiteboard(&Whiteboard {
            id: id.clone(),
            name,
            ..Whiteboard::default()
        })?;
        Ok(format!("Created whiteboard {id}"))
    }

    fn edit_whiteboard(
        &mut self,
        id: &str,
        name: Option<&str>,
        projects: Option<Vec<String>>,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("changes whiteboards")?;
        let mut whiteboard = find(self.tx.as_ref(), id)?;
        if let Some(name) = name {
            whiteboard.name = required("the name", name, TITLE_MAX)?;
        }
        if let Some(mut projects) = projects {
            projects.sort();
            projects.dedup();
            for project in &projects {
                crate::projects::existing(self.tx.as_ref(), project)?;
            }
            whiteboard.projects = projects;
        }
        self.tx.put_whiteboard(&whiteboard)?;
        Ok(format!("Saved whiteboard {id}"))
    }

    fn remove_whiteboard(&mut self, id: &str) -> Result<String, CoreError> {
        self.writer.owner_only("removes whiteboards")?;
        find(self.tx.as_ref(), id)?;
        self.tx.remove_whiteboard(id)?;
        Ok(format!("Removed whiteboard {id}"))
    }

    /// No whiteboard is left about a project that is gone.
    pub(crate) fn forget_project(&mut self, project: &str) -> Result<(), CoreError> {
        for mut whiteboard in self.tx.whiteboards()? {
            if whiteboard.projects.iter().any(|one| one == project) {
                whiteboard.projects.retain(|one| one != project);
                self.tx.put_whiteboard(&whiteboard)?;
            }
        }
        Ok(())
    }
}
