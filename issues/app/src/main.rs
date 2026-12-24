use std::sync::Arc;

use morgan_issues_app::{DaemonBackend, Workspace, init, window_frame};

fn main() {
    let backend = match DaemonBackend::from_env() {
        Ok(backend) => Arc::new(backend),
        Err(message) => {
            eprintln!("morgan-issues: {message}");
            std::process::exit(1);
        }
    };
    let frame = window_frame(backend.as_ref());
    morgan_ui::run(
        "Morgan Issues",
        "morgan-issues",
        frame,
        move |window, cx| {
            init(cx);
            Workspace::new(backend, window, cx)
        },
    );
}
