//! `doc.read` with `format: markdown` (#192): the compiled document instead of its blocks.

use morgan_core::Store;
use morgan_tools::{Actor, Caller, Registry, ToolError};
use serde_json::{Value, json};

struct Harness {
    _dir: tempfile::TempDir,
    store: Store,
    registry: Registry,
    caller: Caller,
}

impl Harness {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
        Self {
            _dir: dir,
            store,
            registry: Registry::standard(),
            caller: Caller::new(Actor::new("Maya's agent")),
        }
    }

    fn call(&mut self, name: &str, arguments: Value) -> Result<Value, ToolError> {
        self.registry
            .call(&mut self.store, &self.caller, name, arguments)
    }

    /// A doc with a heading, a paragraph and a checked item; returns its link.
    fn launch_checklist(&mut self) -> String {
        let created = self
            .call("node.create", json!({"kind":"doc","x":0,"y":0}))
            .unwrap();
        let id = created["content_id"].as_str().unwrap().to_owned();
        let read = self.call("doc.read", json!({"doc_id": id})).unwrap();
        let patched = self
            .call(
                "doc.patch",
                // Without `after` an insert goes first, so the last block comes first.
                json!({"doc_id": id, "base_heads": read["heads"], "ops": [
                    {"op":"insert","block_type":"list_item","text":"Banner ready","attrs":{"list":"check","checked":true}},
                    {"op":"insert","block_type":"paragraph","text":"Prices go live at nine."},
                    {"op":"insert","block_type":"heading","text":"Before the sale","attrs":{"level":1}}
                ]}),
            )
            .unwrap();
        patched["link"].as_str().unwrap().to_owned()
    }
}

#[test]
fn markdown_replaces_the_blocks_and_keeps_the_rest() {
    let mut h = Harness::new();
    let link = h.launch_checklist();
    let read = h
        .call("doc.read", json!({"doc_id": link, "format": "markdown"}))
        .unwrap();
    assert!(read.get("blocks").is_none(), "{read}");
    for key in ["doc_id", "link", "title", "heads", "threads"] {
        assert!(read.get(key).is_some(), "{key} missing in {read}");
    }
    let markdown = read["markdown"].as_str().unwrap();
    assert!(
        markdown.contains("## Before the sale\n\nPrices go live at nine.\n\n- [x] Banner ready\n"),
        "{markdown}"
    );
}

#[test]
fn blocks_stay_the_default_and_can_be_asked_for() {
    let mut h = Harness::new();
    let link = h.launch_checklist();
    for args in [
        json!({"doc_id": link}),
        json!({"doc_id": link, "format": "blocks"}),
    ] {
        let read = h.call("doc.read", args).unwrap();
        assert_eq!(read["blocks"].as_array().unwrap().len(), 3);
        assert!(read.get("markdown").is_none(), "{read}");
    }
}

#[test]
fn an_unknown_format_is_refused() {
    let mut h = Harness::new();
    let link = h.launch_checklist();
    let error = h
        .call("doc.read", json!({"doc_id": link, "format": "html"}))
        .unwrap_err();
    assert!(matches!(error, ToolError::InvalidArguments(_)), "{error:?}");
}

#[test]
fn the_schema_offers_both_formats() {
    let registry = Registry::standard();
    let caller = Caller::new(Actor::agent());
    let read = registry
        .tools(&caller)
        .find(|tool| tool.name() == "doc.read")
        .unwrap();
    let schema = serde_json::to_string(read.input_schema().as_ref()).unwrap();
    assert!(
        schema.contains("\"blocks\"") && schema.contains("\"markdown\""),
        "{schema}"
    );
}
