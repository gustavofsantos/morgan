use std::sync::Arc;

use morgan_issues_app::{DaemonBackend, Workspace, init};

fn main() {
    let backend = match DaemonBackend::from_env() {
        Ok(backend) => Arc::new(backend),
        Err(message) => {
            eprintln!("morgan-issues: {message}");
            std::process::exit(1);
        }
    };
    morgan_ui::run("Morgan Issues", "morgan-issues", move |window, cx| {
        init(cx);
        Workspace::new(backend, window, cx)
    });
}
