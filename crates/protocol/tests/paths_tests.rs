use std::collections::HashMap;
use std::path::PathBuf;

use morgan_protocol::paths::RuntimePaths;

fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
    let map: HashMap<String, String> = pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    move |name| map.get(name).cloned()
}

#[test]
fn morgan_home_holds_everything() {
    let paths =
        RuntimePaths::from_env(env(&[("MORGAN_HOME", "/tmp/m"), ("HOME", "/home/maya")])).unwrap();
    assert_eq!(paths.socket(), PathBuf::from("/tmp/m/morgan.sock"));
    assert_eq!(paths.lock(), PathBuf::from("/tmp/m/daemon.lock"));
    assert_eq!(paths.log(), PathBuf::from("/tmp/m/daemon.log"));
    assert_eq!(paths.database(), PathBuf::from("/tmp/m/main.sqlite"));
}

#[test]
fn without_morgan_home_it_follows_the_platform() {
    let plain =
        RuntimePaths::from_env(env(&[("HOME", "/home/maya"), ("MORGAN_HOME", "")])).unwrap();
    let xdg = RuntimePaths::from_env(env(&[
        ("HOME", "/home/maya"),
        ("XDG_RUNTIME_DIR", "/run/user/1"),
        ("XDG_DATA_HOME", "/data"),
    ]))
    .unwrap();
    if cfg!(target_os = "linux") {
        assert_eq!(plain.dir, PathBuf::from("/home/maya/.morgan"));
        assert_eq!(plain.data, PathBuf::from("/home/maya/.local/share/morgan"));
        assert_eq!(xdg.dir, PathBuf::from("/run/user/1/morgan"));
        assert_eq!(xdg.data, PathBuf::from("/data/morgan"));
    } else {
        assert_eq!(plain.dir, PathBuf::from("/home/maya/.morgan"));
        assert_eq!(xdg.data, PathBuf::from("/home/maya/.morgan"));
    }
    assert!(RuntimePaths::from_env(env(&[])).is_none());
    assert!(RuntimePaths::current().is_some() || std::env::var("HOME").is_err());
}

#[test]
fn the_database_can_move_alone() {
    let paths =
        RuntimePaths::from_env(env(&[("MORGAN_HOME", "/tmp/m"), ("MORGAN_DATA_DIR", "/d")]))
            .unwrap();
    assert_eq!(paths.socket(), PathBuf::from("/tmp/m/morgan.sock"));
    assert_eq!(paths.database(), PathBuf::from("/d/main.sqlite"));
}
