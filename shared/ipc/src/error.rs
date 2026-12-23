#[derive(Debug, thiserror::Error)]
pub enum IpcError {
    #[error("cannot reach the daemon: {0}")]
    Io(#[from] std::io::Error),
    #[error("unreadable message: {0}")]
    Format(#[from] serde_json::Error),
    #[error("the daemon closed the connection")]
    Closed,
    #[error("the running daemon is newer (version {0}): update this program")]
    Newer(u32),
    #[error("the daemon did not start; see daemon.log in the data folder")]
    NoDaemon,
}
