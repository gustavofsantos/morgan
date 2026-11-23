//! "New terminal" on the board (#182): the default folder, `~` expansion, and the row it creates.

use std::path::{Path, PathBuf};

use morgan_core::settings;

use super::{expand_home, terminal_folder};
use crate::app::{AppState, app_state};

fn state(dir: &tempfile::TempDir) -> AppState {
    let store = morgan_core::Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let env = settings::Env {
        config: Some(dir.path().join("config.toml").into()),
        ..settings::Env::default()
    };
    app_state(store, env)
}

#[test]
fn a_tilde_names_the_home_folder() {
    let home = Path::new("/home/jun");
    assert_eq!(expand_home("~", Some(home)), PathBuf::from("/home/jun"));
    assert_eq!(
        expand_home(" ~/code/storefront ", Some(home)),
        PathBuf::from("/home/jun/code/storefront")
    );
    assert_eq!(expand_home("~priya", Some(home)), PathBuf::from("~priya"));
    assert_eq!(expand_home("~/code", None), PathBuf::from("~/code"));
    assert_eq!(
        expand_home("/srv/lumen", Some(home)),
        PathBuf::from("/srv/lumen")
    );
}

#[test]
fn a_terminal_folder_is_an_existing_full_path() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(
        terminal_folder(dir.path().to_str().unwrap(), None).unwrap(),
        dir.path()
    );
    assert!(
        terminal_folder("code/storefront", None)
            .unwrap_err()
            .contains("full path")
    );
    assert!(
        terminal_folder("/no/such/storefront", None)
            .unwrap_err()
            .contains("not a folder")
    );
}

#[test]
fn new_terminal_defaults_to_the_last_folder_and_creates_a_row_not_started() {
    let dir = tempfile::tempdir().unwrap();
    let state = state(&dir);
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().to_string_lossy().into_owned();

    let created = state.create_terminal(path.clone(), 80, 24).unwrap();
    assert_eq!(created.state, "new");
    assert_eq!((created.cols, created.rows), (80, 24));
    assert_eq!(created.folder, path);
    assert_eq!(state.terminal_defaults().unwrap().folder, path);
    let json = serde_json::to_value(&created).unwrap();
    assert_eq!(json["state"], "new");

    assert!(
        state
            .create_terminal("/no/such/storefront".into(), 80, 24)
            .is_err()
    );
    assert!(state.create_terminal(path, 0, 24).is_err());
}
