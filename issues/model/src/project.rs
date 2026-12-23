use serde::{Deserialize, Serialize};

/// Something issues are about, on any board.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub color: ProjectColor,
}

/// Which of the colours a project is marked with.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectColor {
    #[default]
    Blue,
    Pink,
    Amber,
    Green,
    Gray,
}
