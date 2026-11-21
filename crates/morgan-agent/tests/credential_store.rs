#![cfg(unix)]

use morgan_agent::credentials::{
    CredentialError, CredentialKey, CredentialRecord, CredentialStore, FileCredentialStore,
};
use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    sync::Barrier,
};

fn record(client_id: &str, subject: &str, generation: u64) -> CredentialRecord {
    CredentialRecord {
        key: CredentialKey {
            issuer: "https://issuer.example".into(),
            client_id: client_id.into(),
            subject: subject.into(),
        },
        email: Some("fixture@example.invalid".into()),
        host_id: "urn:uuid:fixture".into(),
        id_token: format!("fixture-id-{generation}"),
        access_token: format!("fixture-access-{generation}"),
        refresh_token: Some(format!("fixture-refresh-{generation}")),
        scopes: vec!["openid".into(), "chatgpt.tokens.use.direct".into()],
        expires_at: generation + 3600,
        saved_at: generation,
    }
}

fn only_record_file(data_dir: &Path) -> PathBuf {
    let files: Vec<_> = fs::read_dir(data_dir.join("credentials"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(files.len(), 1);
    files.into_iter().next().unwrap()
}

#[test]
fn credentials_round_trip_in_owner_only_storage_and_delete_is_idempotent() {
    let temp = tempfile::tempdir().unwrap();
    let data_dir = temp.path().join("morgan-data");
    let store = FileCredentialStore::new(&data_dir);
    let first = record("client-fixture", "user-fixture", 1);
    assert!(store.get(&first.key).unwrap().is_none());
    store.delete(&first.key).unwrap();
    assert!(!data_dir.exists());

    store.put(&first).unwrap();
    assert_eq!(
        fs::metadata(data_dir.join("credentials"))
            .unwrap()
            .permissions()
            .mode()
            & 0o7777,
        0o700
    );
    assert_eq!(
        fs::metadata(only_record_file(&data_dir))
            .unwrap()
            .permissions()
            .mode()
            & 0o7777,
        0o600
    );

    let reopened = FileCredentialStore::new(&data_dir);
    let actual = reopened.get(&first.key).unwrap().unwrap();
    assert!(actual.key == first.key);
    assert_eq!(actual.email, first.email);
    assert_eq!(actual.host_id, first.host_id);
    assert_eq!(actual.id_token, first.id_token);
    assert_eq!(actual.access_token, first.access_token);
    assert_eq!(actual.refresh_token, first.refresh_token);
    assert_eq!(actual.scopes, first.scopes);
    assert_eq!(actual.expires_at, first.expires_at);
    assert_eq!(actual.saved_at, first.saved_at);

    reopened.delete(&first.key).unwrap();
    reopened.delete(&first.key).unwrap();
    assert!(store.get(&first.key).unwrap().is_none());
}

#[test]
fn lookup_and_delete_are_scoped_to_both_registration_and_subject() {
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let first = record("../same-client", "same-subject", 1);
    let another_account = record("../same-client", "other-subject", 2);
    let another_client = record("other-client", "same-subject", 3);
    for entry in [&first, &another_account, &another_client] {
        store.put(entry).unwrap();
    }
    store.delete(&first.key).unwrap();
    assert!(store.get(&first.key).unwrap().is_none());
    assert_eq!(
        store.get(&another_account.key).unwrap().unwrap().saved_at,
        2
    );
    assert_eq!(store.get(&another_client.key).unwrap().unwrap().saved_at, 3);
    assert!(!temp.path().join("same-client").exists());
}

#[test]
fn concurrent_readers_see_complete_token_sets_during_refresh_replacement() {
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let old = record("client-fixture", "user-fixture", 1);
    store.put(&old).unwrap();
    let start = Barrier::new(2);

    std::thread::scope(|threads| {
        threads.spawn(|| {
            start.wait();
            for _ in 0..32 {
                let current = store.get(&old.key).unwrap().unwrap();
                let expected = record(&old.key.client_id, &old.key.subject, current.saved_at);
                assert_eq!(current.access_token, expected.access_token);
                assert_eq!(current.refresh_token, expected.refresh_token);
                assert_eq!(current.id_token, expected.id_token);
                assert_eq!(current.expires_at, expected.expires_at);
            }
        });
        start.wait();
        for generation in 2..=10 {
            store
                .put(&record(&old.key.client_id, &old.key.subject, generation))
                .unwrap();
        }
    });
    assert_eq!(store.get(&old.key).unwrap().unwrap().saved_at, 10);
    assert!(
        only_record_file(temp.path())
            .extension()
            .is_some_and(|extension| extension == "json")
    );
}

#[test]
fn broader_permissions_prevent_reads_and_directory_writes() {
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let first = record("client-fixture", "user-fixture", 1);
    store.put(&first).unwrap();

    let file = only_record_file(temp.path());
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(matches!(
        store.get(&first.key),
        Err(CredentialError::UnsafeStorage)
    ));
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();

    fs::set_permissions(
        temp.path().join("credentials"),
        fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    assert!(matches!(
        store.get(&first.key),
        Err(CredentialError::UnsafeStorage)
    ));
    assert!(matches!(
        store.put(&first),
        Err(CredentialError::UnsafeStorage)
    ));
}

#[test]
fn lookup_refuses_linked_files_and_credential_directories() {
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let first = record("client-fixture", "user-fixture", 1);
    store.put(&first).unwrap();
    let file = only_record_file(temp.path());

    let copy = temp.path().join("linked-record");
    fs::hard_link(&file, &copy).unwrap();
    assert!(matches!(
        store.get(&first.key),
        Err(CredentialError::UnsafeStorage)
    ));
    fs::remove_file(&file).unwrap();
    symlink(&copy, &file).unwrap();
    assert!(matches!(
        store.get(&first.key),
        Err(CredentialError::UnsafeStorage)
    ));

    let directory = temp.path().join("credentials");
    let moved = temp.path().join("moved");
    fs::rename(&directory, &moved).unwrap();
    symlink(&moved, &directory).unwrap();
    assert!(matches!(
        store.get(&first.key),
        Err(CredentialError::UnsafeStorage)
    ));
    assert!(matches!(
        store.put(&first),
        Err(CredentialError::UnsafeStorage)
    ));
}

#[test]
fn malformed_records_report_safe_errors_and_cannot_change_the_account_key() {
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let first = record("client-fixture", "user-fixture", 1);
    store.put(&first).unwrap();
    let file = only_record_file(temp.path());
    let mut content: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    content["key"]["subject"] = "other-account".into();
    fs::write(&file, content.to_string()).unwrap();
    assert!(matches!(
        store.get(&first.key),
        Err(CredentialError::InvalidRecord)
    ));

    content["key"]["subject"] = first.key.subject.clone().into();
    content["expires_at"] = first.access_token.clone().into();
    fs::write(&file, content.to_string()).unwrap();
    let Err(error) = store.get(&first.key) else {
        panic!("expected an invalid record");
    };
    assert!(matches!(error, CredentialError::InvalidRecord));
    assert!(!format!("{error:?} {error}").contains(&first.access_token));
}
