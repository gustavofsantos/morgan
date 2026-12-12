use morgan_protocol::Author;

/// Who acts, and in which workspace. The shell fills it: locally the workspace is `main`, the app
/// acts as the person and each MCP connection as its agent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ctx {
    pub workspace: String,
    pub author: Author,
    /// The connection an agent writes through, so its writes can be grouped.
    pub connection: Option<String>,
    /// The write token an agent passed, if any.
    pub token: Option<String>,
}

pub const LOCAL_WORKSPACE: &str = "main";

impl Ctx {
    /// The person at the app.
    pub fn person() -> Self {
        Self {
            workspace: LOCAL_WORKSPACE.into(),
            author: Author::Person,
            connection: None,
            token: None,
        }
    }

    /// An agent, named by its MCP client, on one connection.
    pub fn agent(name: impl Into<String>, connection: impl Into<String>) -> Self {
        Self {
            workspace: LOCAL_WORKSPACE.into(),
            author: Author::Agent { name: name.into() },
            connection: Some(connection.into()),
            token: None,
        }
    }

    /// The same agent, writing with a token.
    pub fn with_token(&self, token: Option<String>) -> Self {
        Self {
            token,
            ..self.clone()
        }
    }
}
