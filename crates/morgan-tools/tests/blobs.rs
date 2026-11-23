//! `blob.read` (#145): a stored image or file by its hash, as metadata or text.

use morgan_core::Store;
use morgan_tools::{AGENT_TOOLS, Actor, Caller, Registry, ToolError};
use serde_json::{Value, json};

const PRICE_SHEET: &[u8] = b"sku,price\nTEE-01,19.00\n";

struct Fixture {
    _dir: tempfile::TempDir,
    store: Store,
    registry: Registry,
    caller: Caller,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
        Self {
            _dir: dir,
            store,
            registry: Registry::standard(),
            caller: Caller::new(Actor::claude_code()),
        }
    }

    fn put(&mut self, bytes: &[u8], mime: &str, name: &str) -> String {
        self.store.put_blob(bytes, mime, name).unwrap().hash
    }

    fn read(&mut self, args: Value) -> Result<Value, ToolError> {
        self.registry
            .call(&mut self.store, &self.caller, "blob.read", args)
    }
}

#[test]
fn reads_a_blob_record_by_default() {
    let mut fx = Fixture::new();
    let hash = fx.put(PRICE_SHEET, "text/csv", "price-sheet.csv");
    let read = fx.read(json!({ "hash": hash })).unwrap();
    assert_eq!(read["mime"], "text/csv");
    assert_eq!(read["name"], "price-sheet.csv");
    assert_eq!(read["size"], PRICE_SHEET.len());
    assert!(read["path"].as_str().unwrap().ends_with(&hash));
    assert!(read.get("text").is_none());
    assert!(AGENT_TOOLS.contains(&"blob.read"));
}

#[test]
fn reads_text_content_and_cuts_long_text() {
    let mut fx = Fixture::new();
    let hash = fx.put(PRICE_SHEET, "text/csv", "price-sheet.csv");
    let read = fx.read(json!({ "hash": hash, "as": "text" })).unwrap();
    assert_eq!(read["text"], "sku,price\nTEE-01,19.00\n");
    assert!(read.get("note").is_none());

    // 1 MiB of "é" (two bytes each) plus one more byte: the cut lands between characters.
    let mut long = "é".repeat(512 * 1024).into_bytes();
    long.insert(0, b'x');
    let hash = fx.put(&long, "text/plain", "notes.txt");
    let read = fx.read(json!({ "hash": hash, "as": "text" })).unwrap();
    assert_eq!(read["text"].as_str().unwrap().len(), 1024 * 1024 - 1);
    assert!(read["note"].as_str().unwrap().contains("first"));
}

#[test]
fn never_returns_image_bytes() {
    let mut fx = Fixture::new();
    let hash = fx.put(
        &[0x89, b'P', b'N', b'G', 0xff, 0xfe],
        "image/png",
        "tote.png",
    );
    let error = fx.read(json!({ "hash": hash, "as": "text" })).unwrap_err();
    assert!(error.message().contains("not UTF-8 text"), "{error:?}");
    let read = fx.read(json!({ "hash": hash, "as": "metadata" })).unwrap();
    assert_eq!(read["mime"], "image/png");
}

#[test]
fn refuses_a_bad_or_unknown_hash() {
    let mut fx = Fixture::new();
    for hash in ["../morgan.sqlite3".to_owned(), "0".repeat(64)] {
        let error = fx.read(json!({ "hash": hash })).unwrap_err();
        assert!(
            matches!(error, ToolError::InvalidParams(_)),
            "{hash}: {error:?}"
        );
    }
}
