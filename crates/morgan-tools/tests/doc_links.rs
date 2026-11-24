//! Document links (#191): every doc tool takes `morgan://doc/<id>` where it takes a document ID.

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

    /// The Launch checklist doc, and the link `doc.read` gives for it.
    fn launch_checklist(&mut self) -> (String, String) {
        let created = self
            .call("node.create", json!({"kind":"doc","x":0,"y":0}))
            .unwrap();
        let id = created["content_id"].as_str().unwrap().to_owned();
        let read = self.call("doc.read", json!({"doc_id": id})).unwrap();
        (id, read["link"].as_str().unwrap().to_owned())
    }
}

#[test]
fn doc_read_returns_the_link_and_reads_by_it() {
    let mut h = Harness::new();
    let (id, link) = h.launch_checklist();
    assert_eq!(link, format!("morgan://doc/{id}"));

    let read = h.call("doc.read", json!({"doc_id": link})).unwrap();
    assert_eq!(read["doc_id"], id.as_str());
}

#[test]
fn patch_comment_reply_and_resolve_take_a_link() {
    let mut h = Harness::new();
    let (id, link) = h.launch_checklist();
    let read = h.call("doc.read", json!({"doc_id": link})).unwrap();
    let patched = h
        .call(
            "doc.patch",
            json!({"doc_id": link, "base_heads": read["heads"], "ops": [
                {"op":"insert","block_type":"paragraph","text":"Confirm sale prices with Priya"}
            ]}),
        )
        .unwrap();
    assert_eq!(patched["doc_id"], id.as_str());

    let thread = h
        .call(
            "doc.comment",
            json!({"anchor": {"document": format!("<{link}>")}, "body": "Who owns the banner?"}),
        )
        .unwrap();
    let thread_id = thread["thread_id"].clone();
    h.call(
        "doc.reply",
        json!({"doc_id": link, "thread_id": thread_id, "body": "Jun does."}),
    )
    .unwrap();
    h.call(
        "doc.resolve",
        json!({"doc_id": link, "thread_id": thread_id, "resolved": true}),
    )
    .unwrap();

    let read = h.call("doc.read", json!({"doc_id": id})).unwrap();
    let thread = &read["threads"][0];
    assert_eq!(thread["anchor"]["document"], id.as_str());
    assert_eq!(thread["resolved"], true);
    assert_eq!(thread["messages"].as_array().unwrap().len(), 2);
}

#[test]
fn presence_takes_a_link() {
    let mut h = Harness::new();
    let (_, link) = h.launch_checklist();
    let read = h.call("doc.read", json!({"doc_id": link})).unwrap();
    let patched = h
        .call(
            "doc.patch",
            json!({"doc_id": link, "base_heads": read["heads"], "ops": [
                {"op":"insert","block_type":"paragraph","text":"Check stock"}
            ]}),
        )
        .unwrap();
    let block_id = patched["blocks"][0]["id"].clone();
    h.call(
        "doc.set_presence",
        json!({"doc_id": link, "session_id": "maya-agent-1", "writer_name": "Maya's agent",
               "block_id": block_id, "anchor": 0, "head": 5}),
    )
    .unwrap();
    let present = h.call("doc.presence", json!({"doc_id": link})).unwrap();
    assert_eq!(present["cursors"].as_array().unwrap().len(), 1);
}

#[test]
fn another_kind_of_link_is_refused_with_the_expected_form() {
    let mut h = Harness::new();
    let error = h
        .call("doc.read", json!({"doc_id": "morgan://board/summer-sale"}))
        .unwrap_err();
    let ToolError::InvalidArguments(message) = error else {
        panic!("expected invalid arguments, got {error:?}");
    };
    assert!(message.contains("morgan://doc/<doc id>"), "{message}");
}

#[test]
fn the_doc_id_schema_says_a_link_is_accepted() {
    let registry = Registry::standard();
    let caller = Caller::new(Actor::agent());
    let read = registry
        .tools(&caller)
        .find(|tool| tool.name() == "doc.read")
        .unwrap();
    let description = read.input_schema()["properties"]["doc_id"]["description"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    assert!(description.contains("morgan://doc/"), "{description}");
}
