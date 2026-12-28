//! From `mi doc` to a command of the model.

use std::fs;
use std::path::Path;

use morgan_issues_model::{Command, DocumentWrite, Read, Write};

use crate::doc_args::DocCommand;
use crate::request::write;

pub(crate) fn command(doc: DocCommand) -> Result<Command, String> {
    Ok(match doc {
        DocCommand::List { project } => Command::Read(Read::Documents(project)),
        DocCommand::Show { id } => Command::Read(Read::Document(id)),
        DocCommand::Create {
            title,
            file,
            projects,
            right,
        } => {
            let body = file.as_deref().map(text).transpose()?.unwrap_or_default();
            let new = Write::Document(DocumentWrite::Create {
                title,
                body,
                projects,
            });
            write(right, new)
        }
        DocCommand::Write { id, file, right } => {
            let edit = Write::Document(DocumentWrite::Edit {
                document: id,
                title: None,
                body: Some(text(&file)?),
                projects: None,
            });
            write(right, edit)
        }
    })
}

fn text(file: &Path) -> Result<String, String> {
    fs::read_to_string(file).map_err(|error| format!("cannot read {}: {error}", file.display()))
}
