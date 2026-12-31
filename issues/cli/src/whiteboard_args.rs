//! The arguments of `mi whiteboard`. The doc comments are its `--help`.

use clap::Subcommand;
use morgan_issues_model::ItemColor;

use crate::args::Right;

/// To write on a whiteboard, ask for its token: `mi token request --name "what you do"
/// mi://whiteboard/<id>`. Only the owner creates and removes whiteboards.
#[derive(Debug, Subcommand)]
pub enum WhiteboardCommand {
    /// Every whiteboard, its id and the projects it is about.
    List,
    /// What is on a whiteboard: its items by id, then the arrows between boxes.
    Show { id: String },
    /// Draw a box. It goes under what is there.
    Box {
        id: String,
        #[arg(allow_hyphen_values = true)]
        text: String,
        /// white, yellow, blue, green, pink or purple.
        #[arg(long)]
        color: Option<ItemColor>,
        #[command(flatten)]
        right: Right,
    },
    /// Stick a note. It goes under what is there.
    Note {
        id: String,
        #[arg(allow_hyphen_values = true)]
        text: String,
        /// white, yellow, blue, green, pink or purple.
        #[arg(long)]
        color: Option<ItemColor>,
        #[command(flatten)]
        right: Right,
    },
    /// Write text by itself. It goes under what is there.
    Text {
        id: String,
        #[arg(allow_hyphen_values = true)]
        text: String,
        #[command(flatten)]
        right: Right,
    },
    /// Change the text or colour of an item.
    Edit {
        id: String,
        /// The item's id, as `show` gives it: b1, n2.
        item: String,
        #[arg(long, allow_hyphen_values = true)]
        text: Option<String>,
        /// white, yellow, blue, green, pink or purple.
        #[arg(long)]
        color: Option<ItemColor>,
        #[command(flatten)]
        right: Right,
    },
    /// Take an item off, with its arrows.
    Remove {
        id: String,
        item: String,
        #[command(flatten)]
        right: Right,
    },
    /// Draw an arrow from a box to another.
    Connect {
        id: String,
        from: String,
        to: String,
        #[command(flatten)]
        right: Right,
    },
    /// Take an arrow away.
    Disconnect {
        id: String,
        from: String,
        to: String,
        #[command(flatten)]
        right: Right,
    },
}
