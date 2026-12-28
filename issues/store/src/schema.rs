//! The database, one step per version. Never edit an old step: append one.

use rusqlite::Connection;

const MIGRATIONS: &[&str] = &[
    "
CREATE TABLE boards (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE issues (number INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE comments (seq INTEGER PRIMARY KEY, issue INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE history (seq INTEGER PRIMARY KEY, issue INTEGER NOT NULL, data TEXT NOT NULL);
CREATE INDEX comments_by_issue ON comments (issue, seq);
CREATE INDEX history_by_issue ON history (issue, seq);
",
    r#"
CREATE TABLE relation_types (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE relations (kind TEXT NOT NULL, source INTEGER NOT NULL, target INTEGER NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY (kind, source, target));
INSERT INTO relation_types (id, data) VALUES
  ('depends-on', '{"id":"depends-on","name":"Depends on","inverse_id":"blocks","inverse":"Blocks"}'),
  ('related-to', '{"id":"related-to","name":"Related to","inverse_id":"related-to","inverse":"Related to"}'),
  ('subtask-of', '{"id":"subtask-of","name":"Subtask of","inverse_id":"has-subtask","inverse":"Has subtask"}'),
  ('duplicate-of', '{"id":"duplicate-of","name":"Duplicate of","inverse_id":"duplicated-by","inverse":"Duplicated by"}');
"#,
    "
CREATE TABLE projects (id TEXT PRIMARY KEY, data TEXT NOT NULL);
",
    "
CREATE TABLE settings (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE workspaces (name TEXT PRIMARY KEY, data TEXT NOT NULL);
",
    // The type that came with the tracker is the one that makes subtasks.
    "
UPDATE relation_types SET data = json_set(data, '$.nests', json('true')) WHERE id = 'subtask-of';
",
    // Every board has a done column, the one already drawn so or else the last. The type that
    // makes subtasks is always there.
    r#"
UPDATE boards SET data = json_set(data, '$.done', COALESCE(
  (SELECT json_extract(value, '$.id') FROM json_each(boards.data, '$.columns')
    WHERE json_extract(value, '$.mark') = 'done' LIMIT 1),
  json_extract(data, '$.columns[#-1].id')));
INSERT OR REPLACE INTO relation_types (id, data)
  SELECT 'subtask-of', '{"id":"subtask-of","name":"Subtask of","inverse_id":"has-subtask","inverse":"Has subtask","nests":true}'
  WHERE NOT EXISTS (SELECT 1 FROM relation_types WHERE json_extract(data, '$.nests'));
"#,
    // Every board has a backlog, where new issues start: the column already so named or drawn,
    // else a new one before the others. No issue moves.
    "
UPDATE boards SET data = json_set(data, '$.columns', json((
  SELECT json_group_array(json(value)) FROM (
    SELECT json_object('id', 'backlog', 'name', 'Backlog', 'purpose', '', 'enter_when', '',
      'leave_when', '', 'requires_comment', json('false'), 'agents_can_move_here', json('true'),
      'mark', 'auto') AS value, -1 AS place
    UNION ALL SELECT value, key FROM json_each(boards.data, '$.columns')
    ORDER BY place))))
  WHERE NOT EXISTS (SELECT 1 FROM json_each(boards.data, '$.columns')
    WHERE json_extract(value, '$.id') = 'backlog' OR json_extract(value, '$.mark') = 'backlog');
UPDATE boards SET data = json_set(data, '$.intake',
  (SELECT json_extract(value, '$.id') FROM json_each(boards.data, '$.columns')
    WHERE json_extract(value, '$.id') = 'backlog' OR json_extract(value, '$.mark') = 'backlog'
    LIMIT 1));
",
    // The numbers of deleted issues, so that none is given again.
    "
CREATE TABLE deleted_issues (number INTEGER PRIMARY KEY);
",
    // Documents are associated with projects, never inside one. AUTOINCREMENT: a number is not
    // given again.
    "
CREATE TABLE documents (number INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);
CREATE TABLE document_projects (document INTEGER NOT NULL, project TEXT NOT NULL,
  PRIMARY KEY (document, project));
",
];

/// Brings the database to the newest version and says whether it was empty until now. A database from
/// a newer Morgan is refused.
pub(crate) fn migrate(connection: &mut Connection) -> Result<bool, String> {
    let text = |error: rusqlite::Error| error.to_string();
    let version: u32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(text)?;
    let steps = (1_u32..).zip(MIGRATIONS);
    if usize::try_from(version).map_or(true, |done| done > MIGRATIONS.len()) {
        return Err("the database is from a newer Morgan Issues: update it".to_owned());
    }
    for (number, step) in steps.filter(|(number, _)| *number > version) {
        let transaction = connection.transaction().map_err(text)?;
        transaction.execute_batch(step).map_err(text)?;
        transaction
            .pragma_update(None, "user_version", number)
            .map_err(text)?;
        transaction.commit().map_err(text)?;
    }
    Ok(version == 0)
}
