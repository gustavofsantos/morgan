use serde::{Deserialize, Serialize};

/// Who did something: the owner of the tracker, or an agent under the name it gave for its token.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "name", rename_all = "lowercase")]
pub enum Actor {
    Owner,
    Agent(String),
}

impl Actor {
    #[must_use]
    pub fn name(&self) -> &str {
        match self {
            Self::Owner => "owner",
            Self::Agent(name) => name,
        }
    }
}
