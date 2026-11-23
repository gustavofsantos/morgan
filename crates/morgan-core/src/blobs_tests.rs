//! The blob store (#145): content-addressed files, one per distinct content, read only by hash.

use crate::blobs::{BLOB_DIR, check_hash, hash_of};
use crate::{Error, Store};

const PRICE_SHEET: &[u8] = b"sku,price\nTEE-01,19.00\nTOTE-02,24.00\n";
/// SHA-256 of the empty input, a well-known value.
const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

fn blob_files(dir: &tempfile::TempDir) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir.path().join(BLOB_DIR))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn hashes_bytes_as_lowercase_hex_sha256() {
    assert_eq!(hash_of(b""), EMPTY_SHA256);
    assert!(check_hash(EMPTY_SHA256).is_ok());
}

#[test]
fn stores_a_blob_under_its_hash_and_records_it() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let info = store
        .put_blob(PRICE_SHEET, "text/csv", " price-sheet.csv ")
        .unwrap();
    assert_eq!(info.hash, hash_of(PRICE_SHEET));
    assert_eq!(info.size, PRICE_SHEET.len() as i64);
    assert_eq!(info.mime, "text/csv");
    assert_eq!(info.name, "price-sheet.csv");
    assert!(info.created_at > 0);
    assert_eq!(
        blob_files(&dir),
        std::slice::from_ref(&info.hash),
        "no temp file left"
    );
    assert_eq!(
        std::fs::read(dir.path().join(BLOB_DIR).join(&info.hash)).unwrap(),
        PRICE_SHEET
    );
    let (read, bytes) = store.read_blob(&info.hash).unwrap();
    assert_eq!((read, bytes.as_slice()), (info, PRICE_SHEET));
}

#[test]
fn the_same_bytes_stored_twice_keep_one_file_and_the_first_record() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let first = store
        .put_blob(PRICE_SHEET, "text/csv", "price-sheet.csv")
        .unwrap();
    let second = store
        .put_blob(PRICE_SHEET, "text/plain", "copy.txt")
        .unwrap();
    assert_eq!(first, second);
    assert_eq!(blob_files(&dir).len(), 1);
    let rows: i64 = store
        .conn
        .query_row("SELECT COUNT(*) FROM blobs", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 1);
}

#[test]
fn a_file_left_by_a_crash_before_its_row_is_recorded_on_the_next_put() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let blobs = dir.path().join(BLOB_DIR);
    std::fs::create_dir_all(&blobs).unwrap();
    std::fs::write(blobs.join(hash_of(PRICE_SHEET)), PRICE_SHEET).unwrap();
    assert!(matches!(
        store.blob_path(&hash_of(PRICE_SHEET)),
        Err(Error::BlobMissing(_))
    ));
    let info = store.put_blob(PRICE_SHEET, "text/csv", "").unwrap();
    assert_eq!(info.name, "");
    assert!(store.blob_path(&info.hash).unwrap().starts_with(&blobs));
}

#[test]
fn refuses_hashes_that_could_reach_outside_the_blob_folder() {
    let dir = tempfile::tempdir().unwrap();
    let store = open_store(&dir);
    let upper = EMPTY_SHA256.to_uppercase();
    let traversal = format!("../{}", &EMPTY_SHA256[3..]);
    for bad in [
        "",
        "../s.sqlite3",
        "s.sqlite3",
        upper.as_str(),
        traversal.as_str(),
    ] {
        assert!(
            matches!(store.read_blob(bad), Err(Error::InvalidBlob(_))),
            "{bad:?} was accepted"
        );
        assert!(matches!(store.blob_info(bad), Err(Error::InvalidBlob(_))));
    }
}

#[test]
fn a_hash_the_store_does_not_have_is_missing() {
    let dir = tempfile::tempdir().unwrap();
    let store = open_store(&dir);
    assert_eq!(store.blob_info(EMPTY_SHA256).unwrap(), None);
    assert!(matches!(
        store.read_blob(EMPTY_SHA256),
        Err(Error::BlobMissing(_))
    ));
}

#[test]
fn refuses_a_blob_without_a_mime_type() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    assert!(matches!(
        store.put_blob(PRICE_SHEET, "  ", "price-sheet.csv"),
        Err(Error::InvalidBlob(_))
    ));
}

#[test]
fn reports_a_blob_folder_it_cannot_create() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    // A file where the folder should be.
    std::fs::write(dir.path().join(BLOB_DIR), b"").unwrap();
    assert!(matches!(
        store.put_blob(PRICE_SHEET, "text/csv", "price-sheet.csv"),
        Err(Error::BlobIo { .. })
    ));
}
