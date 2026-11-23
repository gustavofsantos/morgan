//! Board history (#154): the History panel lists a board's batches and restores a version.
//! Reading a version is `open_board_records` with `at_seq`.

use morgan_core::board_log::{HistoryPage, SeqRange};

use super::{AppState, lock};

impl AppState {
    /// The board's batches before `before` (all when `None`), newest first.
    pub(crate) fn board_history(
        &self,
        board_id: String,
        limit: Option<usize>,
        before: Option<i64>,
    ) -> Result<HistoryPage, String> {
        lock(self)?
            .store
            .board_history(&board_id, limit, before)
            .map_err(|error| error.to_string())
    }

    /// Restores the board to how it was at `at_seq`, as one new batch attributed to the person.
    /// `None` when the board already matches that version. The board poll shows the result.
    pub(crate) fn restore_board_version(
        &self,
        board_id: String,
        at_seq: i64,
    ) -> Result<Option<SeqRange>, String> {
        lock(self)?
            .store
            .restore_board_version(&board_id, at_seq)
            .map_err(|error| error.to_string())
    }
}
