//! A new data folder starts with one board, so there is somewhere to file an issue.

use morgan_issues_core::Core;
use morgan_issues_model::{Auth, BoardPatch, Command, Read, Reply, Write};

use crate::DaemonError;

pub(crate) fn seed(core: &mut Core) -> Result<(), DaemonError> {
    let boards = done(core.run(Command::Read(Read::Boards)))?;
    if boards != Reply::Boards(Vec::new()) {
        return Ok(());
    }
    let patch = BoardPatch {
        purpose: Some("Work that is ready to be done.".to_owned()),
        create_when: Some("The task is clear enough to start.".to_owned()),
        ..BoardPatch::default()
    };
    let create = Write::CreateBoard {
        name: "Delivery".to_owned(),
        patch,
    };
    done(core.run(Command::Write(Auth::Owner, create))).map(drop)
}

fn done(reply: Reply) -> Result<Reply, DaemonError> {
    if let Reply::Failed(failure) = reply {
        return Err(DaemonError::Seed(failure.message));
    }
    Ok(reply)
}
