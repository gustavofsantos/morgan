//! An in-app agent edits the board and a document through the shared tool registry while a person
//! edits the same document: nothing is lost, and the agent's writes carry the session's name.

use std::path::PathBuf;

use futures_util::{StreamExt, future::BoxFuture, stream};
use morgan_agent::{
    agent::{Item, Provider, ProviderError, ProviderRequest, ProviderStream, ToolOutcome},
    scripted::Reply,
};
use morgan_core::Store;
use morgan_tools::{Actor, Caller, Registry};
use serde_json::{Value, json};

use super::*;

/// A model that reads the board, reads a document, patches it, adds a post-it and connects it.
/// Each step answers the previous tool result, as a real model would. Before the patch it runs
/// `ui_edit`: a person typing in the same document through their own connection.
struct Agent {
    path: PathBuf,
    ui_edit: UiEdit,
}

/// What a person does to a document through their own connection.
type UiEdit = Box<dyn Fn(&mut Store, &str) + Send + Sync>;

fn last_result(history: &[&Item]) -> Value {
    history
        .iter()
        .rev()
        .find_map(|item| match item {
            Item::ToolResult {
                outcome: ToolOutcome::Success(value),
                ..
            } => Some(value.clone()),
            _ => None,
        })
        .unwrap_or(Value::Null)
}

impl Provider for Agent {
    fn connection_id(&self) -> &str {
        "scripted"
    }

    fn stream<'a>(
        &'a mut self,
        request: ProviderRequest<'a>,
    ) -> BoxFuture<'a, Result<ProviderStream, ProviderError>> {
        let results = request
            .history
            .iter()
            .filter(|item| matches!(item, Item::ToolResult { .. }))
            .count();
        let previous = last_result(request.history);
        // Everything an earlier step learned stays in the transcript; read the ids from it.
        let seen: Vec<Value> = request
            .history
            .iter()
            .filter_map(|item| match item {
                Item::ToolResult {
                    outcome: ToolOutcome::Success(value),
                    ..
                } => Some(value.clone()),
                _ => None,
            })
            .collect();
        let doc_node = seen.first().and_then(|board| {
            board["nodes"]
                .as_array()?
                .iter()
                .find(|node| node["kind"] == "doc")
                .cloned()
        });
        let script = match results {
            0 => Reply::new().tool_call("c1", "board.read", json!({})).done(),
            1 => {
                let doc = doc_node.as_ref().unwrap()["content_id"].clone();
                Reply::new()
                    .tool_call("c2", "doc.read", json!({"doc_id": doc}))
                    .done()
            }
            2 => {
                let doc = doc_node.as_ref().unwrap()["content_id"].as_str().unwrap();
                // The agent read the document at `previous["heads"]`; now a person edits it.
                let mut store = Store::open(&self.path).unwrap();
                (self.ui_edit)(&mut store, doc);
                Reply::new()
                    .tool_call(
                        "c3",
                        "doc.patch",
                        json!({"doc_id": doc, "base_heads": previous["heads"], "ops": [
                            {"op": "insert", "block_type": "paragraph", "text": "Agent block"}
                        ]}),
                    )
                    .done()
            }
            3 => Reply::new()
                .tool_call(
                    "c4",
                    "postit.create",
                    json!({"x": 640.0, "y": 80.0, "text": "Check stock counts"}),
                )
                .done(),
            4 => {
                let node = doc_node.as_ref().unwrap()["id"].clone();
                Reply::new()
                    .tool_call(
                        "c5",
                        "connection.create",
                        json!({"from_node": node, "to_node": previous["node_id"]}),
                    )
                    .done()
            }
            _ => Reply::new()
                .text("done", "Added a note and linked it.", 64)
                .done(),
        };
        Box::pin(async move { Ok(stream::iter(script).boxed()) })
    }
}

struct Driver(Mutex<Option<Agent>>);

impl RunDriver for Driver {
    fn check(&self) -> Result<(), ProviderError> {
        Ok(())
    }
    fn default_model(&self) -> BoxFuture<'_, Result<String, ProviderError>> {
        Box::pin(async { Ok("scripted".to_owned()) })
    }
    fn provider(&self, _: Option<&Prompt>) -> Result<Box<dyn Provider + '_>, ProviderError> {
        Ok(Box::new(self.0.lock().unwrap().take().expect("one run")))
    }
}

/// The text and attributes of each block, read the way any other process would.
fn texts(store: &mut Store, doc: &str) -> Vec<(String, Value)> {
    let read = Registry::standard()
        .call(
            store,
            &Caller::new(Actor::agent()),
            "doc.read",
            json!({"doc_id": doc}),
        )
        .unwrap();
    read["blocks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|block| {
            (
                block["text"].as_str().unwrap().to_owned(),
                block["attrs"].clone(),
            )
        })
        .collect()
}

#[test]
fn an_agent_edits_the_board_and_a_doc_while_a_person_edits_another_block() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let store = Store::open(&path).unwrap();
    let env = settings::Env {
        config: Some(dir.path().join("config.toml").into()),
        ..settings::Env::default()
    };
    let agent = Agent {
        path: path.clone(),
        ui_edit: Box::new(|store, doc| {
            store
                .edit_doc(doc, None, |content| {
                    content
                        .insert_block(None, morgan_core::blocks::BlockType::Paragraph, "UI block")
                        .map(|_| ())
                })
                .unwrap();
        }),
    };
    let state = app_state_with(store, env, Arc::new(Driver(Mutex::new(Some(agent)))));
    let id = state
        .create_session("Copy assistant".to_owned())
        .unwrap()
        .id;

    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "Add a stock-count note next to the doc".into())
            .unwrap();
        let events = until(&mut subscription, |e| state_is(e, "completed")).await;
        let failed: Vec<_> = events
            .iter()
            .filter(|e| e["type"] == "tool_finished" && e["succeeded"] == false)
            .collect();
        assert!(failed.is_empty(), "{failed:?}");
    });

    // What the run left behind, read through a fresh connection like any other process would.
    let mut store = Store::open(&path).unwrap();
    let board_id = store.default_board().unwrap();
    let items = store
        .read_items(&board_id, &morgan_core::board_log::region::Area::All)
        .unwrap();
    let field = |record: &morgan_core::board_log::Record, name: &str| {
        record[name].as_str().unwrap_or_default().to_owned()
    };
    let nodes: Vec<_> = items
        .iter()
        .filter(|(_, record)| field(record, "type") == "node")
        .collect();
    let (postit_id, _) = nodes
        .iter()
        .find(|(_, record)| {
            field(record, "kind") == "postit"
                && store.content_text(&field(record, "content_id")).unwrap() == "Check stock counts"
        })
        .expect("the agent's post-it is on the board");
    let (doc_node_id, doc_node) = nodes
        .iter()
        .find(|(_, record)| field(record, "kind") == "doc")
        .unwrap();
    let connected = items.iter().any(|(_, record)| {
        field(record, "type") == "connector"
            && record["from"]["id"] == doc_node_id.as_str()
            && record["to"]["id"] == postit_id.as_str()
    });
    assert!(connected, "the post-it is connected to the doc");
    let doc_content = field(doc_node, "content_id");
    let blocks = texts(&mut store, &doc_content);
    let find = |text: &str| {
        blocks
            .iter()
            .find(|(t, _)| t == text)
            .map(|(_, attrs)| attrs.clone())
    };
    assert!(
        find("UI block").is_some(),
        "the person's edit survived: {blocks:?}"
    );
    let agent_attrs = find("Agent block").expect("the agent's edit survived");
    assert_eq!(agent_attrs["author"], "Copy assistant");
}
