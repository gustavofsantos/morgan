//! Documents, and the table that associates them with projects.

use morgan_issues_core::StoreError;
use morgan_issues_model::{Document, DocumentId};
use rusqlite::params;

use crate::transaction::{SqliteTx, failed};

impl SqliteTx<'_> {
    pub(crate) fn all_documents(&self) -> Result<Vec<Document>, StoreError> {
        self.list(
            "SELECT json_set(data, '$.id', number, '$.projects', json((SELECT \
             json_group_array(project) FROM (SELECT project FROM document_projects \
             WHERE document = number ORDER BY rowid)))) \
             FROM documents ORDER BY number",
            [],
        )
    }

    pub(crate) fn insert_document(
        &mut self,
        document: &Document,
    ) -> Result<DocumentId, StoreError> {
        let data = serde_json::to_string(document).map_err(failed)?;
        self.0
            .execute("INSERT INTO documents (data) VALUES (?1)", [data])
            .map_err(failed)?;
        let number = u32::try_from(self.0.last_insert_rowid()).map_err(failed)?;
        let id = DocumentId(number);
        self.associate(id, &document.projects)?;
        Ok(id)
    }

    pub(crate) fn update_document(&mut self, document: &Document) -> Result<(), StoreError> {
        let query = "UPDATE documents SET data = ?2 WHERE number = ?1";
        self.save(query, document.id.0, document)?;
        self.associate(document.id, &document.projects)
    }

    pub(crate) fn remove_document(&mut self, id: DocumentId) -> Result<(), StoreError> {
        self.associate(id, &[])?;
        self.0
            .execute("DELETE FROM documents WHERE number = ?1", [id.0])
            .map_err(failed)
            .map(drop)
    }

    /// Makes these the document's projects.
    fn associate(&mut self, id: DocumentId, projects: &[String]) -> Result<(), StoreError> {
        self.0
            .execute("DELETE FROM document_projects WHERE document = ?1", [id.0])
            .map_err(failed)?;
        for project in projects {
            let query =
                "INSERT OR IGNORE INTO document_projects (document, project) VALUES (?1, ?2)";
            self.0
                .execute(query, params![id.0, project])
                .map_err(failed)?;
        }
        Ok(())
    }
}
