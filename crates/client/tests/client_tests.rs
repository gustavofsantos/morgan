use std::sync::{Arc, Mutex};
use std::time::Duration;

use morgan_client::{AppClient, ClientError, ClientEvent, Daemon};
use morgan_daemon::{Exit, Options, run};
use morgan_protocol::paths::RuntimePaths;
use morgan_protocol::{ClientKind, Command, ErrorCode, Layout};

fn daemon(dir: &std::path::Path) -> Daemon {
    Daemon {
        paths: RuntimePaths::new(dir),
        // Never spawned in these tests: the daemon runs in-process, or the spawn must fail.
        program: dir.join("no-such-morgan"),
    }
}

async fn start(
    dir: &std::path::Path,
    idle_ms: u64,
) -> tokio::task::JoinHandle<std::io::Result<Exit>> {
    let paths = RuntimePaths::new(dir);
    let _ = std::fs::remove_file(paths.socket());
    let task = tokio::spawn(run(Options {
        paths: paths.clone(),
        idle: Duration::from_millis(idle_ms),
    }));
    while !paths.socket().exists() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    task
}

#[tokio::test]
async fn the_app_client_asks_hears_and_reconnects() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(dir.path(), 60_000).await;
    let heard = Arc::new(Mutex::new(Vec::new()));
    let sink = heard.clone();
    let client = AppClient::new(daemon(dir.path()), move |event| {
        sink.lock().unwrap().push(event)
    });

    let created = client
        .request(Command::CreateBoard {
            title: "Redesenho do checkout".into(),
            layout: Layout::Whiteboard,
        })
        .await
        .unwrap();
    assert_eq!(created["value"]["title"], "Redesenho do checkout");
    let missing = client
        .request(Command::Read {
            uri: "morgan://note/x".into(),
        })
        .await
        .unwrap_err();
    assert_eq!(missing.code, ErrorCode::NotFound);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(matches!(heard.lock().unwrap()[0], ClientEvent::Event(_)));

    // The daemon goes away; the next request finds a new one and says so.
    running.abort();
    let _ = running.await;
    let _restarted = start(dir.path(), 60_000).await;
    let mut listed = client.request(Command::ListBoards).await;
    if listed.is_err() {
        listed = client.request(Command::ListBoards).await;
    }
    assert_eq!(listed.unwrap()[0]["title"], "Redesenho do checkout");
    assert!(heard.lock().unwrap().contains(&ClientEvent::Reconnected));
}

#[tokio::test]
async fn with_no_daemon_and_no_binary_it_says_so() {
    let dir = tempfile::tempdir().unwrap();
    let error = daemon(dir.path())
        .connect(ClientKind::App)
        .await
        .err()
        .unwrap();
    assert!(matches!(error, ClientError::Unavailable(_)));
    let client = AppClient::new(daemon(dir.path()), |_| {});
    let failed = client.request(Command::ListBoards).await.unwrap_err();
    assert_eq!(failed.code, ErrorCode::Unavailable);
}

#[tokio::test]
async fn staying_connected_hears_agents_without_asking() {
    let dir = tempfile::tempdir().unwrap();
    let running = start(dir.path(), 60_000).await;
    let heard = Arc::new(Mutex::new(Vec::new()));
    let sink = heard.clone();
    let client = Arc::new(AppClient::new(daemon(dir.path()), move |event| {
        sink.lock().unwrap().push(event)
    }));
    client.ensure_connected().await.unwrap();
    let keeper = tokio::spawn({
        let client = client.clone();
        async move { client.stay_connected(Duration::from_millis(20)).await }
    });

    // The daemon restarts; the app reconnects on its own and hears the next write.
    running.abort();
    let _ = running.await;
    let _restarted = start(dir.path(), 60_000).await;
    let other = AppClient::new(daemon(dir.path()), |_| {});
    for _ in 0..100 {
        if heard.lock().unwrap().contains(&ClientEvent::Reconnected) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    other
        .request(Command::CreateBoard {
            title: "Do agente".into(),
            layout: Layout::Whiteboard,
        })
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    let events = heard.lock().unwrap().clone();
    keeper.abort();
    assert!(events.contains(&ClientEvent::Reconnected));
    assert!(
        events
            .iter()
            .any(|event| matches!(event, ClientEvent::Event(_)))
    );
}
