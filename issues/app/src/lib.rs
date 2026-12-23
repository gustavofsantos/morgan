//! The Morgan Issues interface. It never sees the rules or the database, only a [`Backend`].

mod activity;
mod backend;
mod board;
mod cards;
mod column_editor;
mod data;
mod dialogs;
mod issue;
mod issue_render;
mod list;
mod priority_picker;
mod relation_dialog;
mod relation_types;
mod relations_section;
mod settings;
mod settings_render;
mod shell;
mod sidebar;
mod text;
mod topbar;
mod workspace;

pub use backend::{Backend, DaemonBackend};
pub use workspace::{Workspace, init};
