use super::*;

fn env_with_home(home: &Path) -> Env {
    Env {
        home: Some(home.to_owned()),
        platform_data_dir: Some(home.join(".local/share")),
        ..Env::default()
    }
}

#[test]
fn config_path_prefers_morgan_config_then_xdg_then_home() {
    let mut env = env_with_home(Path::new("/home/u"));
    assert_eq!(
        config_path(&env).unwrap(),
        Path::new("/home/u/.config/morgan/config.toml")
    );
    env.xdg_config_home = Some("relative/ignored".into());
    assert_eq!(
        config_path(&env).unwrap(),
        Path::new("/home/u/.config/morgan/config.toml")
    );
    env.xdg_config_home = Some("/xdg".into());
    assert_eq!(
        config_path(&env).unwrap(),
        Path::new("/xdg/morgan/config.toml")
    );
    env.config = Some("/tmp/c.toml".into());
    assert_eq!(config_path(&env).unwrap(), Path::new("/tmp/c.toml"));
}

#[test]
fn config_path_without_home_is_an_error() {
    assert!(matches!(
        config_path(&Env::default()),
        Err(SettingsError::NoConfigPath)
    ));
}

#[test]
fn missing_file_loads_defaults_and_is_not_created() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan/config.toml");
    let loaded = load(&path);
    assert_eq!(loaded.settings, Settings::default());
    assert!(loaded.settings.canvas.grid);
    assert_eq!(loaded.error, None);
    assert!(!path.exists());
}

#[test]
fn reads_hand_written_values_and_ignores_unknown_keys() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    std::fs::write(
        &path,
        "data_dir = \"~/notes\"\nfuture = 1\n[canvas]\ngrid = false\n",
    )
    .unwrap();
    let loaded = load(&path);
    assert_eq!(loaded.error, None);
    assert_eq!(loaded.settings.data_dir.as_deref(), Some("~/notes"));
    assert!(!loaded.settings.canvas.grid);
}

#[test]
fn invalid_file_falls_back_to_defaults_with_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    for text in [
        "[canvas\n",
        "[canvas]\ngrid = \"yes\"\n",
        "data_dir = \"notes\"\n",
    ] {
        std::fs::write(&path, text).unwrap();
        let loaded = load(&path);
        assert_eq!(loaded.settings, Settings::default(), "{text}");
        assert!(loaded.error.is_some(), "{text}");
    }
}

#[test]
fn unreadable_file_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    // A directory where the file should be cannot be read as text.
    let loaded = load(dir.path());
    assert!(loaded.error.unwrap().contains("cannot read"));
}

#[test]
fn update_creates_the_file_and_parent_folder() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan/config.toml");
    let saved = update(
        &path,
        &SettingsUpdate {
            canvas_grid: Some(false),
            data_dir: Some(Some("/data/morgan".into())),
        },
    )
    .unwrap();
    assert!(!saved.canvas.grid);
    assert_eq!(load(&path).settings, saved);
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "data_dir = \"/data/morgan\"\n\n[canvas]\ngrid = false\n"
    );
}

#[test]
fn update_keeps_comments_order_and_unknown_keys() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    let original =
        "# my settings\nfuture = 1 # keep me\n\n[canvas]\n# dots\ngrid = true\nzoom = 2\n";
    std::fs::write(&path, original).unwrap();
    update(
        &path,
        &SettingsUpdate {
            canvas_grid: Some(false),
            ..SettingsUpdate::default()
        },
    )
    .unwrap();
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        original.replace("grid = true", "grid = false")
    );
}

#[test]
fn update_with_null_data_dir_removes_the_key() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    std::fs::write(&path, "data_dir = \"~/a\"\n").unwrap();
    let change: SettingsUpdate = serde_json::from_str(r#"{"data_dir": null}"#).unwrap();
    assert_eq!(change.data_dir, Some(None));
    update(&path, &change).unwrap();
    assert_eq!(load(&path).settings.data_dir, None);
    let untouched: SettingsUpdate = serde_json::from_str("{}").unwrap();
    assert_eq!(untouched.data_dir, None);
}

#[test]
fn update_refuses_an_invalid_file_and_leaves_it_alone() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    std::fs::write(&path, "[canvas\n").unwrap();
    let result = update(
        &path,
        &SettingsUpdate {
            canvas_grid: Some(false),
            ..SettingsUpdate::default()
        },
    );
    assert!(matches!(result, Err(SettingsError::Invalid { .. })));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "[canvas\n");
}

#[test]
fn update_rejects_a_relative_data_dir() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    let result = update(
        &path,
        &SettingsUpdate {
            data_dir: Some(Some("notes".into())),
            ..SettingsUpdate::default()
        },
    );
    assert!(matches!(result, Err(SettingsError::BadDataDir(_))));
    assert!(!path.exists());
}

#[test]
fn update_reports_a_read_failure() {
    let dir = tempfile::tempdir().unwrap();
    // A file where the parent folder should be cannot be read through.
    std::fs::write(dir.path().join("blocker"), "").unwrap();
    let result = update(
        &dir.path().join("blocker/config.toml"),
        &SettingsUpdate::default(),
    );
    assert!(matches!(result, Err(SettingsError::Read { .. })));
}

#[test]
fn update_reports_a_write_failure() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    // The write goes through a sibling temp file named after this process; a directory in that
    // spot makes the write fail whoever runs the test, with no file permissions involved.
    let temp = dir
        .path()
        .join(format!(".config.toml.{}.tmp", std::process::id()));
    std::fs::create_dir(&temp).unwrap();
    let result = update(&path, &SettingsUpdate::default());
    assert!(
        matches!(result, Err(SettingsError::Write { .. })),
        "{result:?}"
    );
    assert!(!path.exists(), "a failed write leaves no config behind");
}

#[test]
fn data_dir_resolves_env_then_config_then_default() {
    let home = Path::new("/home/u");
    let mut env = env_with_home(home);
    let mut settings = Settings::default();
    assert_eq!(
        resolve_data_dir(&env, &settings).unwrap(),
        (home.join(".local/share/morgan"), DataDirSource::Default)
    );
    settings.data_dir = Some("~/notes".into());
    assert_eq!(
        resolve_data_dir(&env, &settings).unwrap(),
        (home.join("notes"), DataDirSource::Config)
    );
    settings.data_dir = Some("/abs".into());
    assert_eq!(
        resolve_data_dir(&env, &settings).unwrap().0,
        Path::new("/abs")
    );
    env.data_dir = Some("/from-env".into());
    assert_eq!(
        resolve_data_dir(&env, &settings).unwrap(),
        (PathBuf::from("/from-env"), DataDirSource::Env)
    );
}

#[test]
fn data_dir_without_platform_default_is_an_error() {
    assert!(resolve_data_dir(&Env::default(), &Settings::default()).is_err());
}

#[test]
fn view_reports_restart_and_existing_store_at_the_next_folder() {
    let dir = tempfile::tempdir().unwrap();
    let config = dir.path().join("config.toml");
    let next = dir.path().join("next");
    std::fs::create_dir_all(&next).unwrap();
    std::fs::write(next.join("morgan.sqlite3"), "").unwrap();
    let env = Env {
        config: Some(config.clone().into()),
        ..env_with_home(dir.path())
    };
    let active = dir.path().join(".local/share/morgan");

    let before = view(&env, &active).unwrap();
    assert_eq!(before.path, config);
    assert!(!before.data_dir.restart_required);
    assert_eq!(before.data_dir.source, DataDirSource::Default);

    update(
        &config,
        &SettingsUpdate {
            data_dir: Some(Some(next.display().to_string())),
            ..SettingsUpdate::default()
        },
    )
    .unwrap();
    let after = view(&env, &active).unwrap();
    assert_eq!(after.data_dir.next, next);
    assert!(after.data_dir.restart_required);
    assert!(after.data_dir.store_exists_at_next);
    assert_eq!(after.error, None);
}

#[test]
fn revision_moves_when_the_file_is_created_edited_or_removed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.toml");
    assert_eq!(revision(&path), "absent");
    std::fs::write(&path, "a = 1\n").unwrap();
    let first = revision(&path);
    assert_ne!(first, "absent");
    assert_eq!(revision(&path), first);
    std::fs::write(&path, "a = 12\n").unwrap();
    assert_ne!(revision(&path), first);
    std::fs::remove_file(&path).unwrap();
    assert_eq!(revision(&path), "absent");
}
