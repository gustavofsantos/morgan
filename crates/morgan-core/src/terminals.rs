//! Terminal rows (#182): what a `terminal` node points at. A terminal's folder is a path on this
//! machine, so the row is machine-local: never in a board's op log or a CRDT, never shared with
//! `morgan mcp` (#180). The process itself lives in the app (`morgan-terminal`); this row is what
//! survives it: folder, shell, size, state, exit code and the last screen.

use rusqlite::{OptionalExtension, Row, Transaction, params};
use serde::Serialize;

use crate::board::{new_id, now_ms};
use crate::{Error, Result, Store};

/// Where a terminal's process is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TerminalState {
    /// Created (or copied) and not started yet.
    New,
    Running,
    /// The shell exited by itself; `exit_code` says how.
    Exited,
    /// The app quit (or crashed) while it ran.
    StoppedByQuit,
}

impl TerminalState {
    pub fn as_str(self) -> &'static str {
        match self {
            TerminalState::New => "new",
            TerminalState::Running => "running",
            TerminalState::Exited => "exited",
            TerminalState::StoppedByQuit => "stopped_by_quit",
        }
    }

    fn parse(value: &str) -> Result<Self> {
        match value {
            "new" => Ok(TerminalState::New),
            "running" => Ok(TerminalState::Running),
            "exited" => Ok(TerminalState::Exited),
            "stopped_by_quit" => Ok(TerminalState::StoppedByQuit),
            other => Err(Error::InvalidTerminal(format!("unknown state {other}"))),
        }
    }
}

/// One `terminals` row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TerminalRow {
    pub id: String,
    /// A folder on this machine.
    pub folder: String,
    /// The shell it starts.
    pub shell: String,
    pub cols: u16,
    pub rows: u16,
    pub title: String,
    pub state: TerminalState,
    pub exit_code: Option<i64>,
    /// `state_formatted()` of the screen: saved every few seconds while it runs, and when it ends.
    pub last_screen: Option<String>,
    pub created_at: i64,
    pub ended_at: Option<i64>,
    /// Set while no node places it (its node was removed).
    pub archived_at: Option<i64>,
}

/// What a new terminal needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewTerminal {
    pub folder: String,
    pub shell: String,
    pub cols: u16,
    pub rows: u16,
}

const COLUMNS: &str = "id, folder, shell, cols, rows, title, state, exit_code, last_screen, \
                       created_at, ended_at, archived_at";

fn from_row(row: &Row<'_>) -> rusqlite::Result<(TerminalRow, String)> {
    let terminal = TerminalRow {
        id: row.get(0)?,
        folder: row.get(1)?,
        shell: row.get(2)?,
        cols: row.get(3)?,
        rows: row.get(4)?,
        title: row.get(5)?,
        state: TerminalState::New,
        exit_code: row.get(7)?,
        last_screen: row.get(8)?,
        created_at: row.get(9)?,
        ended_at: row.get(10)?,
        archived_at: row.get(11)?,
    };
    Ok((terminal, row.get(6)?))
}

/// A terminal's title before it has one of its own: the folder's last component.
pub fn folder_title(folder: &str) -> String {
    let trimmed = folder.trim_end_matches('/');
    let last = trimmed.rsplit('/').next().unwrap_or_default();
    if last.is_empty() {
        folder.to_owned()
    } else {
        last.to_owned()
    }
}

fn check(new: &NewTerminal) -> Result<()> {
    if new.folder.trim().is_empty() {
        return Err(Error::InvalidTerminal("the folder is empty".into()));
    }
    if new.shell.trim().is_empty() {
        return Err(Error::InvalidTerminal("the shell is empty".into()));
    }
    if new.cols == 0 || new.rows == 0 {
        return Err(Error::InvalidTerminal(format!(
            "a terminal needs at least one column and one row, got {}×{}",
            new.cols, new.rows
        )));
    }
    Ok(())
}

fn insert(conn: &rusqlite::Connection, new: &NewTerminal) -> Result<String> {
    let id = new_id();
    conn.execute(
        "INSERT INTO terminals (id, folder, shell, cols, rows, title, state, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'new', ?7)",
        params![
            id,
            new.folder,
            new.shell,
            new.cols,
            new.rows,
            folder_title(&new.folder),
            now_ms()
        ],
    )?;
    Ok(id)
}

fn read(conn: &rusqlite::Connection, id: &str) -> Result<TerminalRow> {
    let found = conn
        .query_row(
            &format!("SELECT {COLUMNS} FROM terminals WHERE id = ?1"),
            [id],
            from_row,
        )
        .optional()?;
    let (mut terminal, state) = found.ok_or(Error::TerminalMissing)?;
    terminal.state = TerminalState::parse(&state)?;
    Ok(terminal)
}

impl Store {
    /// Creates a terminal row, not started (`new`). Its title is the folder's name.
    pub fn create_terminal(&mut self, new: &NewTerminal) -> Result<TerminalRow> {
        let _span = tracing::info_span!("core.create_terminal").entered();
        check(new)?;
        let id = insert(&self.conn, new)?;
        read(&self.conn, &id)
    }

    pub fn terminal(&self, id: &str) -> Result<TerminalRow> {
        read(&self.conn, id)
    }

    /// Marks a terminal running at this size (the view started it, or restarted an ended one). A
    /// restart replaces the old screen: the saved one is cleared until the new shell's is saved.
    pub fn start_terminal(&mut self, id: &str, cols: u16, rows: u16) -> Result<TerminalRow> {
        if cols == 0 || rows == 0 {
            return Err(Error::InvalidTerminal(format!(
                "a terminal needs at least one column and one row, got {cols}×{rows}"
            )));
        }
        let changed = self.conn.execute(
            "UPDATE terminals SET state = 'running', cols = ?2, rows = ?3,
                    exit_code = NULL, ended_at = NULL, last_screen = NULL WHERE id = ?1",
            params![id, cols, rows],
        )?;
        if changed == 0 {
            return Err(Error::TerminalMissing);
        }
        read(&self.conn, id)
    }

    /// Records how a terminal ended and keeps its last screen (`state_formatted()` text).
    pub fn end_terminal(
        &mut self,
        id: &str,
        state: TerminalState,
        exit_code: Option<i64>,
        last_screen: &str,
    ) -> Result<()> {
        self.conn.execute(
            "UPDATE terminals SET state = ?2, exit_code = ?3, last_screen = ?4, ended_at = ?5
             WHERE id = ?1",
            params![id, state.as_str(), exit_code, last_screen, now_ms()],
        )?;
        Ok(())
    }

    /// Saves a running terminal's screen (`state_formatted()` text), so a crash leaves a recent
    /// one. A terminal that is no longer running keeps the screen its ending saved.
    pub fn save_terminal_screen(&mut self, id: &str, screen: &str) -> Result<bool> {
        let changed = self.conn.execute(
            "UPDATE terminals SET last_screen = ?2 WHERE id = ?1 AND state = 'running'",
            params![id, screen],
        )?;
        Ok(changed == 1)
    }

    /// The window or program title (OSC 0/2). Machine-local, like the rest of the row.
    pub fn set_terminal_title(&mut self, id: &str, title: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE terminals SET title = ?2 WHERE id = ?1",
            params![id, title],
        )?;
        Ok(())
    }

    /// A terminal still `running` at startup lost its process to a quit or a crash: no terminal
    /// outlives the app. Returns how many were marked.
    pub fn mark_running_terminals_stopped(&mut self) -> Result<usize> {
        Ok(self.conn.execute(
            "UPDATE terminals SET state = 'stopped_by_quit', ended_at = ?1 WHERE state = 'running'",
            [now_ms()],
        )?)
    }

    /// The folder of the terminal created last, for the next one's default.
    pub fn last_terminal_folder(&self) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT folder FROM terminals ORDER BY created_at DESC, id DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()?)
    }
}

/// A copy of a terminal (#182, copy `Duplicate`): a new row in the same folder, with the same
/// shell and size, not started. Returns its id.
pub(crate) fn copy_terminal(tx: &Transaction<'_>, id: &str) -> Result<String> {
    let source = read(tx, id)?;
    insert(
        tx,
        &NewTerminal {
            folder: source.folder,
            shell: source.shell,
            cols: source.cols,
            rows: source.rows,
        },
    )
}

/// Follows its node: archived while the node is removed, back when the node comes back.
pub(crate) fn set_archived(
    tx: &rusqlite::Connection,
    id: &str,
    archived_at: Option<i64>,
) -> Result<()> {
    tx.execute(
        "UPDATE terminals SET archived_at = ?2 WHERE id = ?1",
        params![id, archived_at],
    )?;
    Ok(())
}
