//! Ties between issues, and the types of tie the owner keeps.

use morgan_issues_model::{ColumnMark, IssueKey, Relation, RelationType, RelationView};

use crate::slug::slug;
use crate::text::{NAME_MAX, required};
use crate::tokens::Leases;
use crate::writes::Writing;
use crate::{CoreError, Tx};

/// What a write on a tie is about: its type, the tie it means, and the one kept if it is.
struct Named {
    kind: RelationType,
    wanted: Relation,
    kept: Option<Relation>,
}

impl Writing<'_> {
    pub(crate) fn relate(
        &mut self,
        key: IssueKey,
        word: &str,
        other: IssueKey,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        let named = self.named(key, word, other, leases)?;
        if key == other {
            return Err(CoreError::Invalid(format!(
                "{key} cannot be tied to itself"
            )));
        }
        if named.kept.is_some() {
            return Err(CoreError::Invalid(format!(
                "{key} and {other} are already tied so"
            )));
        }
        self.tx.add_relation(&named.wanted)?;
        let (here, there) = sides(&named.kind, &named.wanted, key);
        self.record(other, format!("{} {key}", there.to_lowercase()))?;
        self.record(key, format!("{} {other}", here.to_lowercase()))?;
        Ok(format!("{key} {} {other}", here.to_lowercase()))
    }

    pub(crate) fn unrelate(
        &mut self,
        key: IssueKey,
        word: &str,
        other: IssueKey,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        let named = self.named(key, word, other, leases)?;
        let kept = named
            .kept
            .ok_or_else(|| CoreError::Invalid(format!("{key} and {other} are not tied so")))?;
        self.tx.remove_relation(&kept)?;
        let (here, _) = sides(&named.kind, &kept, key);
        let done = format!("no longer {} {other}", here.to_lowercase());
        self.record(key, done.clone())?;
        Ok(format!("{key} {done}"))
    }

    /// Checks the writer's right on `key` and reads what `word` means between the two issues.
    fn named(
        &self,
        key: IssueKey,
        word: &str,
        other: IssueKey,
        leases: &Leases,
    ) -> Result<Named, CoreError> {
        self.issue(key, leases)?;
        self.tx.issue(other)?.ok_or(CoreError::NoIssue(other))?;
        let kind = self
            .tx
            .relation_types()?
            .into_iter()
            .find(|kind| kind.id == word || kind.inverse_id == word)
            .ok_or_else(|| {
                CoreError::Invalid(format!(
                    "there is no relation `{word}`; see them with: mi relation list"
                ))
            })?;
        let (source, target) = if kind.id == word {
            (key, other)
        } else {
            (other, key)
        };
        let wanted = Relation {
            kind: kind.id.clone(),
            source,
            target,
        };
        let kept = find(self.tx.as_ref(), &kind, &wanted)?;
        Ok(Named { kind, wanted, kept })
    }

    pub(crate) fn add_relation_type(
        &mut self,
        name: &str,
        inverse: &str,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("adds a type of relation")?;
        let name = required("the name", name, NAME_MAX)?;
        let inverse = if inverse.trim().is_empty() {
            name.clone()
        } else {
            required("the name of the other side", inverse, NAME_MAX)?
        };
        let kinds = self.tx.relation_types()?;
        let mut taken: Vec<&str> = kinds
            .iter()
            .flat_map(|kind| [kind.id.as_str(), kind.inverse_id.as_str()])
            .collect();
        let id = slug(&name, taken.iter().copied());
        taken.push(&id);
        let inverse_id = if inverse == name {
            id.clone()
        } else {
            slug(&inverse, taken.into_iter())
        };
        let kind = RelationType {
            id: id.clone(),
            name,
            inverse_id,
            inverse,
            nests: false,
        };
        self.tx.put_relation_type(&kind)?;
        Ok(format!("Added the relation `{id}`"))
    }

    pub(crate) fn rename_relation_type(
        &mut self,
        id: &str,
        name: &str,
        inverse: &str,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("renames a type of relation")?;
        let mut kind = self.kind(id)?;
        kind.name = required("the name", name, NAME_MAX)?;
        kind.inverse = if kind.id == kind.inverse_id {
            kind.name.clone()
        } else {
            required("the name of the other side", inverse, NAME_MAX)?
        };
        self.tx.put_relation_type(&kind)?;
        Ok(format!("Renamed the relation `{id}`"))
    }

    fn kind(&self, id: &str) -> Result<RelationType, CoreError> {
        self.tx
            .relation_types()?
            .into_iter()
            .find(|kind| kind.id == id)
            .ok_or_else(|| CoreError::Invalid(format!("there is no relation `{id}`")))
    }

    pub(crate) fn remove_relation_type(&mut self, id: &str) -> Result<String, CoreError> {
        self.writer.owner_only("removes a type of relation")?;
        if self.kind(id)?.nests {
            return Err(CoreError::Invalid(format!(
                "`{id}` is what makes subtasks: it can be renamed, not removed"
            )));
        }
        self.tx.remove_relation_type(id)?;
        Ok(format!("Removed the relation `{id}`"))
    }
}

/// The tie as it is kept, if it is. A type that reads alike both ways matches either order.
fn find(
    tx: &dyn Tx,
    kind: &RelationType,
    wanted: &Relation,
) -> Result<Option<Relation>, CoreError> {
    let alike = kind.id == kind.inverse_id;
    let same = |kept: &Relation| {
        let straight = kept.source == wanted.source && kept.target == wanted.target;
        let turned = kept.source == wanted.target && kept.target == wanted.source;
        kept.kind == wanted.kind && (straight || (alike && turned))
    };
    Ok(tx.relations(wanted.source)?.into_iter().find(same))
}

/// The words for this issue's side and for the other's.
fn sides<'a>(kind: &'a RelationType, relation: &Relation, key: IssueKey) -> (&'a str, &'a str) {
    if relation.source == key {
        (&kind.name, &kind.inverse)
    } else {
        (&kind.inverse, &kind.name)
    }
}

/// Every tie of the issue, grouped by type in the order the types were made.
pub(crate) fn seen_from(tx: &dyn Tx, key: IssueKey) -> Result<Vec<RelationView>, CoreError> {
    let relations = tx.relations(key)?;
    let mut views = Vec::new();
    let boards = tx.boards()?;
    for kind in tx.relation_types()? {
        for relation in relations.iter().filter(|relation| relation.kind == kind.id) {
            let from_here = relation.source == key;
            let other = if from_here {
                relation.target
            } else {
                relation.source
            };
            let issue = tx.issue(other)?.ok_or(CoreError::NoIssue(other))?;

            let (id, name) = if from_here {
                (&kind.id, &kind.name)
            } else {
                (&kind.inverse_id, &kind.inverse)
            };
            views.push(RelationView {
                child: kind.nests && !from_here,
                archived: issue.archived,
                id: id.clone(),
                name: name.clone(),
                other,
                title: issue.title,
                mark: boards
                    .iter()
                    .find(|board| board.id == issue.board)
                    .map_or_else(ColumnMark::default, |board| board.mark_of(&issue.column)),
                column: issue.column,
            });
        }
    }
    Ok(views)
}
