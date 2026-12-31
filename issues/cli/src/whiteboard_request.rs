//! From the arguments of `mi whiteboard` to a command of the model.

use morgan_issues_model::{
    Command, ItemColor, ItemDraft, ItemKind, ItemPatch, Read, WhiteboardWrite, Write,
};

use crate::args::Right;
use crate::request::write;
use crate::whiteboard_args::WhiteboardCommand;

pub(crate) fn command(asked: WhiteboardCommand) -> Command {
    match asked {
        WhiteboardCommand::List => Command::Read(Read::Whiteboards),
        WhiteboardCommand::Show { id } => Command::Read(Read::Whiteboard(bare(id))),
        WhiteboardCommand::Box {
            id,
            text,
            color,
            right,
        } => add(right, id, ItemKind::Box, text, color),
        WhiteboardCommand::Note {
            id,
            text,
            color,
            right,
        } => add(right, id, ItemKind::Note, text, color),
        WhiteboardCommand::Text { id, text, right } => add(right, id, ItemKind::Text, text, None),
        WhiteboardCommand::Edit {
            id,
            item,
            text,
            color,
            right,
        } => {
            let patch = ItemPatch {
                text,
                color,
                ..ItemPatch::default()
            };
            change(
                right,
                WhiteboardWrite::EditItem {
                    whiteboard: bare(id),
                    item,
                    patch,
                },
            )
        }
        WhiteboardCommand::Remove { id, item, right } => change(
            right,
            WhiteboardWrite::RemoveItem {
                whiteboard: bare(id),
                item,
            },
        ),
        WhiteboardCommand::Connect {
            id,
            from,
            to,
            right,
        } => change(
            right,
            WhiteboardWrite::Connect {
                whiteboard: bare(id),
                from,
                to,
            },
        ),
        WhiteboardCommand::Disconnect {
            id,
            from,
            to,
            right,
        } => change(
            right,
            WhiteboardWrite::Disconnect {
                whiteboard: bare(id),
                from,
                to,
            },
        ),
    }
}

fn add(
    right: Right,
    id: String,
    kind: ItemKind,
    text: String,
    color: Option<ItemColor>,
) -> Command {
    let item = ItemDraft {
        kind,
        text,
        color,
        at: None,
    };
    change(
        right,
        WhiteboardWrite::AddItem {
            whiteboard: bare(id),
            item,
        },
    )
}

fn change(right: Right, change: WhiteboardWrite) -> Command {
    write(right, Write::Whiteboard(change))
}

/// Takes `plan` or `mi://whiteboard/plan`.
fn bare(id: String) -> String {
    id.strip_prefix("mi://whiteboard/")
        .map(str::to_owned)
        .unwrap_or(id)
}
