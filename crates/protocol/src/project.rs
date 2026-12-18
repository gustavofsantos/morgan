//! Projects: a name and what is linked to it. Nothing lives inside a project; repositories, agents
//! and items are linked to it, and each can be linked to several projects.

use serde::{Deserialize, Serialize};

use crate::items::Millis;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub address: String,
    pub name: String,
    pub description: String,
    /// Folders on this computer, usually git repositories.
    pub repositories: Vec<String>,
    /// The ids of the linked agents.
    pub agents: Vec<String>,
    /// The addresses of the linked items (boards).
    pub items: Vec<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
}

/// A new project's fields.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectInit {
    pub name: String,
    pub description: Option<String>,
}

/// The fields of a project to change; absent fields stay. Lists replace the whole list.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectPatch {
    pub name: Option<String>,
    pub description: Option<String>,
    pub repositories: Option<Vec<String>>,
    pub agents: Option<Vec<String>>,
    pub items: Option<Vec<String>>,
}
