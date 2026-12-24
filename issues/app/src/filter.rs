//! Narrowing what a board shows, by column, priority and project.

use morgan_issues_model::{Card, ColumnView, Priority};
use serde::{Deserialize, Serialize};

use crate::data::Data;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub(crate) struct Filter {
    /// Column ids of the board on screen.
    pub columns: Vec<String>,
    pub priorities: Vec<Priority>,
    /// Project ids.
    pub projects: Vec<String>,
}

/// One thing the filter asks for.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Criterion {
    Column(String),
    Priority(Priority),
    Project(String),
}

impl Filter {
    pub(crate) fn has(&self, criterion: &Criterion) -> bool {
        match criterion {
            Criterion::Column(id) => self.columns.contains(id),
            Criterion::Priority(priority) => self.priorities.contains(priority),
            Criterion::Project(id) => self.projects.contains(id),
        }
    }

    /// Adds it, or takes it out when it is there.
    pub(crate) fn toggle(&mut self, criterion: &Criterion) {
        match criterion {
            Criterion::Column(id) => toggle(&mut self.columns, id),
            Criterion::Priority(priority) => toggle(&mut self.priorities, priority),
            Criterion::Project(id) => toggle(&mut self.projects, id),
        }
    }

    /// Everything asked for, in the order the kinds are listed.
    pub(crate) fn criteria(&self) -> Vec<Criterion> {
        let columns = self.columns.iter().cloned().map(Criterion::Column);
        let priorities = self.priorities.iter().copied().map(Criterion::Priority);
        let projects = self.projects.iter().cloned().map(Criterion::Project);
        columns.chain(priorities).chain(projects).collect()
    }

    /// Forgets the columns and projects that are gone: asking for them would hide everything, with
    /// no chip to say why.
    pub(crate) fn drop_gone(&mut self, data: &Data) {
        if let Some(board) = &data.board {
            let there = |id: &String| board.columns.iter().any(|column| column.id == *id);
            self.columns.retain(there);
        }
        let there = |id: &String| data.projects.iter().any(|project| project.id == *id);
        self.projects.retain(there);
    }

    /// The columns asked for, with the cards asked for. Any of a kind will do; every kind must.
    pub(crate) fn apply(&self, columns: &[ColumnView]) -> Vec<ColumnView> {
        columns
            .iter()
            .filter(|column| self.columns.is_empty() || self.columns.contains(&column.id))
            .map(|column| {
                let mut column = column.clone();
                column.cards.retain(|card| self.keeps(card));
                column
            })
            .collect()
    }

    fn keeps(&self, card: &Card) -> bool {
        let priority = self.priorities.is_empty() || self.priorities.contains(&card.priority);
        let project = card
            .project
            .as_ref()
            .is_some_and(|project| self.projects.contains(project));
        priority && (self.projects.is_empty() || project)
    }
}

fn toggle<T: Clone + PartialEq>(chosen: &mut Vec<T>, value: &T) {
    if let Some(at) = chosen.iter().position(|one| one == value) {
        chosen.remove(at);
    } else {
        chosen.push(value.clone());
    }
}
