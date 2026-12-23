//! A new data folder starts with one plain board, so there is somewhere to file an issue. It is data
//! like any other: the owner may change or remove all of it, and it does not come back.

use morgan_issues_core::Core;
use morgan_issues_model::{Auth, BoardPatch, Command, Reply, Write};

use crate::DaemonError;

pub(crate) fn seed(core: &mut Core) -> Result<(), DaemonError> {
    let create = Write::CreateBoard {
        name: "Tasks".to_owned(),
        patch: BoardPatch::default(),
    };
    if let Reply::Failed(failure) = core.run(Command::Write(Auth::Owner, create)) {
        return Err(DaemonError::Seed(failure.message));
    }
    Ok(())
}
