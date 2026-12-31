use morgan_issues_core::{StoreError, Tx};
use morgan_issues_model::{
    Board, Comment, CommentId, HistoryEntry, Issue, IssueKey, Project, Relation, RelationType,
    Settings, Whiteboard, Workspace,
};
use rusqlite::{Params, Transaction, params};
use serde::Serialize;
use serde::de::DeserializeOwned;

/// Rows are the JSON of the model's types: the file needs no change when a type gains a field.
pub(crate) struct SqliteTx<'a>(pub Transaction<'a>);

pub(crate) fn failed(error: impl std::fmt::Display) -> StoreError {
    StoreError(error.to_string())
}

impl SqliteTx<'_> {
    fn list<T: DeserializeOwned>(
        &self,
        query: &str,
        values: impl Params,
    ) -> Result<Vec<T>, StoreError> {
        let mut statement = self.0.prepare_cached(query).map_err(failed)?;
        let rows = statement
            .query_map(values, |row| row.get::<_, String>(0))
            .map_err(failed)?;
        rows.map(|row| serde_json::from_str(&row.map_err(failed)?).map_err(failed))
            .collect()
    }

    fn save<T: Serialize>(
        &mut self,
        query: &str,
        key: impl rusqlite::ToSql,
        value: &T,
    ) -> Result<(), StoreError> {
        let data = serde_json::to_string(value).map_err(failed)?;
        self.0
            .execute(query, params![key, data])
            .map_err(failed)
            .map(drop)
    }
}

impl Tx for SqliteTx<'_> {
    fn boards(&self) -> Result<Vec<Board>, StoreError> {
        self.list("SELECT data FROM boards ORDER BY rowid", [])
    }

    fn put_board(&mut self, board: &Board) -> Result<(), StoreError> {
        let query = "INSERT INTO boards (id, data) VALUES (?1, ?2)
                     ON CONFLICT (id) DO UPDATE SET data = excluded.data";
        self.save(query, &board.id, board)
    }

    fn remove_board(&mut self, id: &str) -> Result<(), StoreError> {
        self.0
            .execute("DELETE FROM boards WHERE id = ?1", [id])
            .map_err(failed)
            .map(drop)
    }

    fn issues(&self) -> Result<Vec<Issue>, StoreError> {
        self.list("SELECT data FROM issues ORDER BY number", [])
    }

    fn issue(&self, key: IssueKey) -> Result<Option<Issue>, StoreError> {
        let found = self.list("SELECT data FROM issues WHERE number = ?1", [key.0])?;
        Ok(found.into_iter().next())
    }

    fn put_issue(&mut self, issue: &Issue) -> Result<(), StoreError> {
        let query = "INSERT INTO issues (number, data) VALUES (?1, ?2)
                     ON CONFLICT (number) DO UPDATE SET data = excluded.data";
        self.save(query, issue.key.0, issue)
    }

    fn delete_issue(&mut self, key: IssueKey) -> Result<(), StoreError> {
        for query in [
            "INSERT OR IGNORE INTO deleted_issues (number) VALUES (?1)",
            "DELETE FROM comments WHERE issue = ?1",
            "DELETE FROM history WHERE issue = ?1",
            "DELETE FROM relations WHERE source = ?1 OR target = ?1",
            "DELETE FROM issues WHERE number = ?1",
        ] {
            self.0.execute(query, [key.0]).map_err(failed)?;
        }
        Ok(())
    }

    fn last_number(&self) -> Result<u32, StoreError> {
        let query = "SELECT COALESCE(MAX(number), 0) FROM
                     (SELECT number FROM issues UNION ALL SELECT number FROM deleted_issues)";
        self.0
            .query_row(query, [], |row| row.get(0))
            .map_err(failed)
    }

    fn comments(&self, issue: IssueKey) -> Result<Vec<Comment>, StoreError> {
        self.list(
            "SELECT json_set(data, '$.id', seq) FROM comments WHERE issue = ?1 ORDER BY seq",
            [issue.0],
        )
    }

    fn asking(&self) -> Result<Vec<IssueKey>, StoreError> {
        let query = "SELECT DISTINCT issue FROM comments AS asked \
             WHERE json_array_length(data, '$.answers') > 0 AND NOT EXISTS ( \
             SELECT 1 FROM comments AS said WHERE said.issue = asked.issue \
             AND said.seq > asked.seq AND json_extract(said.data, '$.author.kind') = 'owner')";
        let mut statement = self.0.prepare_cached(query).map_err(failed)?;
        let rows = statement
            .query_map([], |row| row.get::<_, u32>(0))
            .map_err(failed)?;
        rows.map(|row| row.map(IssueKey).map_err(failed)).collect()
    }

    fn add_comment(&mut self, comment: &Comment) -> Result<CommentId, StoreError> {
        let query = "INSERT INTO comments (issue, data) VALUES (?1, ?2)";
        self.save(query, comment.issue.0, comment)?;
        // A row id SQLite gives is never negative.
        Ok(CommentId(self.0.last_insert_rowid().unsigned_abs()))
    }

    fn history(&self, issue: IssueKey) -> Result<Vec<HistoryEntry>, StoreError> {
        self.list(
            "SELECT data FROM history WHERE issue = ?1 ORDER BY seq",
            [issue.0],
        )
    }

    fn add_history(&mut self, issue: IssueKey, entry: &HistoryEntry) -> Result<(), StoreError> {
        let query = "INSERT INTO history (issue, data) VALUES (?1, ?2)";
        self.save(query, issue.0, entry)
    }

    fn relation_types(&self) -> Result<Vec<RelationType>, StoreError> {
        self.list("SELECT data FROM relation_types ORDER BY rowid", [])
    }

    fn put_relation_type(&mut self, kind: &RelationType) -> Result<(), StoreError> {
        let query = "INSERT INTO relation_types (id, data) VALUES (?1, ?2)
                     ON CONFLICT (id) DO UPDATE SET data = excluded.data";
        self.save(query, &kind.id, kind)
    }

    fn remove_relation_type(&mut self, id: &str) -> Result<(), StoreError> {
        self.0
            .execute("DELETE FROM relations WHERE kind = ?1", [id])
            .map_err(failed)?;
        self.0
            .execute("DELETE FROM relation_types WHERE id = ?1", [id])
            .map_err(failed)
            .map(drop)
    }

    fn relations(&self, issue: IssueKey) -> Result<Vec<Relation>, StoreError> {
        self.list(
            "SELECT data FROM relations WHERE source = ?1 OR target = ?1 ORDER BY rowid",
            [issue.0],
        )
    }

    fn add_relation(&mut self, relation: &Relation) -> Result<(), StoreError> {
        let data = serde_json::to_string(relation).map_err(failed)?;
        let query = "INSERT INTO relations (kind, source, target, data) VALUES (?1, ?2, ?3, ?4)";
        let values = params![relation.kind, relation.source.0, relation.target.0, data];
        self.0.execute(query, values).map_err(failed).map(drop)
    }

    fn remove_relation(&mut self, relation: &Relation) -> Result<(), StoreError> {
        let query = "DELETE FROM relations WHERE kind = ?1 AND source = ?2 AND target = ?3";
        let values = params![relation.kind, relation.source.0, relation.target.0];
        self.0.execute(query, values).map_err(failed).map(drop)
    }

    fn projects(&self) -> Result<Vec<Project>, StoreError> {
        self.list("SELECT data FROM projects ORDER BY rowid", [])
    }

    fn put_project(&mut self, project: &Project) -> Result<(), StoreError> {
        let query = "INSERT INTO projects (id, data) VALUES (?1, ?2)
                     ON CONFLICT (id) DO UPDATE SET data = excluded.data";
        self.save(query, &project.id, project)
    }

    fn remove_project(&mut self, id: &str) -> Result<(), StoreError> {
        self.0
            .execute("DELETE FROM projects WHERE id = ?1", [id])
            .map_err(failed)
            .map(drop)
    }

    fn settings(&self) -> Result<Option<Settings>, StoreError> {
        let found = self.list("SELECT data FROM settings", [])?;
        Ok(found.into_iter().next())
    }

    fn put_settings(&mut self, settings: &Settings) -> Result<(), StoreError> {
        let query = "INSERT INTO settings (id, data) VALUES (?1, ?2)
                     ON CONFLICT (id) DO UPDATE SET data = excluded.data";
        self.save(query, 1, settings)
    }

    fn workspaces(&self) -> Result<Vec<Workspace>, StoreError> {
        self.list("SELECT data FROM workspaces ORDER BY rowid", [])
    }

    fn put_workspace(&mut self, workspace: &Workspace) -> Result<(), StoreError> {
        let query = "INSERT INTO workspaces (name, data) VALUES (?1, ?2)
                     ON CONFLICT (name) DO UPDATE SET data = excluded.data";
        self.save(query, &workspace.name, workspace)
    }

    fn remove_workspace(&mut self, name: &str) -> Result<(), StoreError> {
        self.0
            .execute("DELETE FROM workspaces WHERE name = ?1", [name])
            .map_err(failed)
            .map(drop)
    }

    fn whiteboards(&self) -> Result<Vec<Whiteboard>, StoreError> {
        self.list("SELECT data FROM whiteboards ORDER BY rowid", [])
    }

    fn put_whiteboard(&mut self, whiteboard: &Whiteboard) -> Result<(), StoreError> {
        let query = "INSERT INTO whiteboards (id, data) VALUES (?1, ?2)
                     ON CONFLICT (id) DO UPDATE SET data = excluded.data";
        self.save(query, &whiteboard.id, whiteboard)
    }

    fn remove_whiteboard(&mut self, id: &str) -> Result<(), StoreError> {
        self.0
            .execute("DELETE FROM whiteboards WHERE id = ?1", [id])
            .map_err(failed)
            .map(drop)
    }

    fn commit(self: Box<Self>) -> Result<(), StoreError> {
        self.0.commit().map_err(failed)
    }
}
