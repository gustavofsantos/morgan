//! A diagram batch refused: a code agents can branch on, a message for people and the detail the
//! agent needs to try again (the list of changed ids, the valid types).

use serde_json::{Value, json};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub code: &'static str,
    pub message: String,
    pub detail: Value,
}

impl Refusal {
    pub fn new(code: &'static str, message: impl Into<String>, detail: Value) -> Self {
        Self {
            code,
            message: message.into(),
            detail,
        }
    }

    /// The JSON an agent reads: `codigo`, `mensagem` and `detalhe`.
    pub fn json(&self) -> Value {
        json!({"codigo": self.code, "mensagem": self.message, "detalhe": self.detail})
    }
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.json())
    }
}
