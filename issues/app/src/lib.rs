//! The Morgan Issues interface. It never sees the rules or the database, only a [`Backend`].

mod activity;
mod backend;
mod board;
mod board_picker;
mod cards;
mod chrome;
mod column_editor;
mod column_rules;
mod data;
mod dialogs;
mod filter;
mod filter_bar;
mod history;
mod issue;
mod issue_render;
mod list;
mod more_menu;
mod priority_picker;
mod project_dialog;
mod project_mark;
mod project_page;
mod relation_dialog;
mod relation_types;
mod relations_section;
mod search;
mod settings;
mod settings_render;
mod shell;
mod sidebar;
mod sidebar_projects;
mod text;
mod topbar;
mod workspace;
mod writing;

pub use backend::{Backend, DaemonBackend};
pub use workspace::{Workspace, init};
