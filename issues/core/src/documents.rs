//! Documents: written by the owner or by agents, tied to projects and, by naming them, to issues.

use morgan_issues_model::{
    Document, DocumentId, DocumentSummary, DocumentView, DocumentWrite, IssueDraft, IssueKey,
    NamedIssue, mentions,
};

use crate::issues::column_name;
use crate::projects::existing;
use crate::text::{BODY_MAX, TITLE_MAX, optional, required};
use crate::tokens::Leases;
use crate::writes::Writing;
use crate::{CoreError, Tx};

/// A passage of a document that is to become an issue.
struct Passage {
    document: DocumentId,
    board: Option<String>,
    title: String,
    body: String,
    at: usize,
}

fn find(tx: &dyn Tx, id: DocumentId) -> Result<Document, CoreError> {
    tx.documents()?
        .into_iter()
        .find(|document| document.id == id)
        .ok_or(CoreError::NoDocument(id))
}

fn summary(document: Document) -> DocumentSummary {
    DocumentSummary {
        id: document.id,
        title: document.title,
        projects: document.projects,
    }
}

pub(crate) fn list(tx: &dyn Tx, project: Option<&str>) -> Result<Vec<DocumentSummary>, CoreError> {
    let mut documents = tx.documents()?;
    if let Some(id) = project {
        let id = existing(tx, id)?.id;
        documents.retain(|document| document.projects.contains(&id));
    }
    Ok(documents.into_iter().map(summary).collect())
}

/// The documents whose text names the issue.
pub(crate) fn naming(tx: &dyn Tx, key: IssueKey) -> Result<Vec<DocumentSummary>, CoreError> {
    let mut documents = tx.documents()?;
    documents.retain(|document| {
        mentions(&document.body)
            .iter()
            .any(|(_, named)| *named == key)
    });
    Ok(documents.into_iter().map(summary).collect())
}

pub(crate) fn view(
    tx: &dyn Tx,
    id: DocumentId,
    leases: &Leases,
) -> Result<DocumentView, CoreError> {
    let document = find(tx, id)?;
    let boards = tx.boards()?;
    let mut issues: Vec<NamedIssue> = Vec::new();
    for (_, key) in mentions(&document.body) {
        if issues.iter().any(|named| named.card.key == key) {
            continue;
        }
        if let Some(issue) = tx.issue(key)? {
            let board = boards.iter().find(|board| board.id == issue.board);
            let column = board.map_or_else(
                || issue.column.clone(),
                |board| column_name(board, &issue.column),
            );
            let card = crate::views::card(issue, &boards, leases);
            issues.push(NamedIssue { card, column });
        }
    }
    Ok(DocumentView { document, issues })
}

impl Writing<'_> {
    pub(crate) fn document(&mut self, change: DocumentWrite) -> Result<String, CoreError> {
        match change {
            DocumentWrite::Create {
                title,
                body,
                projects,
            } => self.create_document(&title, &body, &projects),
            DocumentWrite::Edit {
                document,
                title,
                body,
                projects,
            } => self.edit_document(
                document,
                title.as_deref(),
                body.as_deref(),
                projects.as_deref(),
            ),
            DocumentWrite::Delete(id) => self.delete_document(id),
            DocumentWrite::IssueFromPassage {
                document,
                board,
                title,
                body,
                at,
            } => self.issue_from_document(Passage {
                document,
                board,
                title,
                body,
                at,
            }),
        }
    }

    fn create_document(
        &mut self,
        title: &str,
        body: &str,
        projects: &[String],
    ) -> Result<String, CoreError> {
        let document = Document {
            id: DocumentId::default(),
            title: required("the title", title, TITLE_MAX)?,
            body: optional("the text", body, BODY_MAX)?,
            projects: self.associated(projects)?,
        };
        Ok(self.tx.add_document(&document)?.to_string())
    }

    fn edit_document(
        &mut self,
        id: DocumentId,
        title: Option<&str>,
        body: Option<&str>,
        projects: Option<&[String]>,
    ) -> Result<String, CoreError> {
        let mut document = find(self.tx.as_ref(), id)?;
        if let Some(title) = title {
            document.title = required("the title", title, TITLE_MAX)?;
        }
        if let Some(body) = body {
            document.body = optional("the text", body, BODY_MAX)?;
        }
        if let Some(projects) = projects {
            document.projects = self.associated(projects)?;
        }
        self.tx.put_document(&document)?;
        Ok(format!("Saved {id}"))
    }

    fn delete_document(&mut self, id: DocumentId) -> Result<String, CoreError> {
        self.writer.owner_only("deletes documents")?;
        find(self.tx.as_ref(), id)?;
        self.tx.delete_document(id)?;
        Ok(format!("Deleted {id}"))
    }

    /// The issue starts in the document's first project, and the text comes to name it.
    fn issue_from_document(&mut self, passage: Passage) -> Result<String, CoreError> {
        let mut document = find(self.tx.as_ref(), passage.document)?;
        let Some((before, after)) = passage.body.split_at_checked(passage.at) else {
            return Err(CoreError::Invalid("the passage is not there".to_owned()));
        };
        let board = match passage.board {
            Some(board) => Some(board),
            None => self.tx.boards()?.first().map(|board| board.id.clone()),
        };
        let draft = IssueDraft {
            board,
            title: passage.title,
            description: format!("From mi://document/{}", document.id),
            project: document.projects.first().cloned(),
            ..IssueDraft::default()
        };
        let done = self.create_issue(&draft)?;
        if let Some(key) = self.touched {
            let body = format!("{before} {key}{after}");
            document.body = optional("the text", &body, BODY_MAX)?;
            self.tx.put_document(&document)?;
        }
        Ok(done)
    }

    /// The projects named, each one that exists, once.
    fn associated(&self, projects: &[String]) -> Result<Vec<String>, CoreError> {
        let mut ids = Vec::new();
        for id in projects {
            let id = existing(self.tx.as_ref(), id)?.id;
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        Ok(ids)
    }
}
