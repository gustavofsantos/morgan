#[derive(Debug, thiserror::Error)]
pub enum DaemonError {
    #[error("data folder: {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Store(#[from] morgan_issues_core::StoreError),
    #[error(transparent)]
    Ipc(#[from] morgan_ipc::IpcError),
    #[error("could not set up the data: {0}")]
    Seed(String),
}
