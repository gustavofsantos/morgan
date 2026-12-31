//! Why a run goes no further.

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Halt {
    /// The owner said so.
    Stopped,
    Failed(String),
}

impl From<String> for Halt {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}
