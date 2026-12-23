use serde::{Deserialize, Serialize};

/// What a project's work happens in. Only the owner writes it: its commands run on this computer.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProjectSetup {
    pub repos: Vec<Repo>,
    /// A folder whose content is copied to the root of each workspace.
    pub files: String,
    /// Run at the root after a workspace is created.
    pub setup: String,
    /// Starts the environment. It has to return: start servers in the background.
    pub up: String,
    /// Stops it.
    pub down: String,
}

/// A repository of a project.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Repo {
    /// Its folder in a workspace.
    pub name: String,
    /// `owner/name` on GitHub, or anything `git clone` takes.
    pub url: String,
}
