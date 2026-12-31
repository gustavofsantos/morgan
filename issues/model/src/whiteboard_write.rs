use serde::{Deserialize, Serialize};

use crate::{ItemColor, ItemKind, WhiteboardItem, WhiteboardLink};

/// A change to the whiteboards. Making, naming and removing them is the owner's; what is on one, an
/// agent with a token of it writes too.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WhiteboardWrite {
    Create {
        name: String,
    },
    /// The fields given replace what is there.
    Edit {
        whiteboard: String,
        name: Option<String>,
        projects: Option<Vec<String>>,
    },
    Remove(String),
    AddItem {
        whiteboard: String,
        item: ItemDraft,
    },
    EditItem {
        whiteboard: String,
        item: String,
        patch: ItemPatch,
    },
    /// Its arrows go with it.
    RemoveItem {
        whiteboard: String,
        item: String,
    },
    /// Puts back what was just removed, as it was, with the arrows it had. Only the owner does it.
    RestoreItem {
        whiteboard: String,
        item: WhiteboardItem,
        links: Vec<WhiteboardLink>,
    },
    Connect {
        whiteboard: String,
        from: String,
        to: String,
    },
    Disconnect {
        whiteboard: String,
        from: String,
        to: String,
    },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemDraft {
    pub kind: ItemKind,
    pub text: String,
    /// The kind's own colour when left out.
    pub color: Option<ItemColor>,
    /// Below what is there when left out.
    pub at: Option<(i32, i32)>,
}

/// The fields to change; the others stay.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemPatch {
    pub text: Option<String>,
    pub color: Option<ItemColor>,
    pub at: Option<(i32, i32)>,
    /// Width and height.
    pub size: Option<(u32, u32)>,
}
