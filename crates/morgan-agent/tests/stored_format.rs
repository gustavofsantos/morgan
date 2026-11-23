//! Transcript rows written by earlier builds must keep loading. Each payload below is the exact JSON
//! an older build stored in `session_items.payload`; changing a type in `agent.rs` that breaks one of
//! them breaks every saved session.

use morgan_agent::{
    agent::{
        AssistantItem, Attachment, Item, Prompt, Reasoning, ReasoningReplay, Settings, ToolCall,
        ToolOutcome,
    },
    session::{create_session, load_transcript},
};
use morgan_core::Store;
use serde_json::{Value, json};

/// `(kind column, payload)` as the first M3 builds wrote them: byte fields as JSON number arrays.
fn legacy_rows() -> Vec<(&'static str, Value)> {
    vec![
        (
            "user",
            json!({"User": {"text": "Hi", "attachments": [{"media_type": "image/png", "data": [137, 80, 78, 71]}]}}),
        ),
        (
            "reasoning",
            json!({"Assistant": {"Reasoning": {"summary": "Thinking", "replay": {"connection_id": "openai-responses:x", "bytes": [123, 125]}}}}),
        ),
        (
            "reasoning",
            json!({"Assistant": {"Reasoning": {"summary": null, "replay": null}}}),
        ),
        (
            "tool_call",
            json!({"Assistant": {"ToolCall": {"id": "call_1", "name": "board.read", "arguments": {"board_id": "b"}}}}),
        ),
        (
            "tool_result",
            json!({"ToolResult": {"call_id": "call_1", "outcome": {"Success": {"nodes": []}}}}),
        ),
        (
            "tool_result",
            json!({"ToolResult": {"call_id": "call_2", "outcome": {"Error": "Tool call interrupted."}}}),
        ),
        (
            "assistant_text",
            json!({"Assistant": {"Text": {"text": "Done.", "item_id": "msg_1"}}}),
        ),
        ("notice", json!({"Notice": "Settings changed."})),
    ]
}

fn expected_items() -> Vec<Item> {
    vec![
        Item::User(Prompt {
            text: "Hi".into(),
            attachments: vec![Attachment {
                media_type: "image/png".into(),
                data: vec![137, 80, 78, 71],
            }],
        }),
        Item::Assistant(AssistantItem::Reasoning(Reasoning {
            summary: Some("Thinking".into()),
            replay: Some(ReasoningReplay {
                connection_id: "openai-responses:x".into(),
                bytes: b"{}".to_vec(),
            }),
        })),
        Item::Assistant(AssistantItem::Reasoning(Reasoning {
            summary: None,
            replay: None,
        })),
        Item::Assistant(AssistantItem::ToolCall(ToolCall {
            id: "call_1".into(),
            name: "board.read".into(),
            arguments: json!({"board_id": "b"}),
        })),
        Item::ToolResult {
            call_id: "call_1".into(),
            outcome: ToolOutcome::Success(json!({"nodes": []})),
        },
        Item::ToolResult {
            call_id: "call_2".into(),
            outcome: ToolOutcome::Error("Tool call interrupted.".into()),
        },
        Item::Assistant(AssistantItem::Text {
            text: "Done.".into(),
            item_id: "msg_1".into(),
            cut_off: false,
        }),
        Item::Notice("Settings changed.".into()),
    ]
}

fn store_with(rows: &[(&str, Value)]) -> (tempfile::TempDir, Store, String) {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let settings = Settings {
        model: "m".into(),
        instructions: None,
        reasoning_effort: None,
        budget: Default::default(),
    };
    let id = create_session(&mut store, "s", &settings).unwrap().id;
    for (seq, (kind, payload)) in rows.iter().enumerate() {
        store
            .append_session_item(&id, seq as i64, kind, payload)
            .unwrap();
    }
    (dir, store, id)
}

fn as_json(items: &[Item]) -> Vec<Value> {
    items
        .iter()
        .map(|item| serde_json::to_value(item).unwrap())
        .collect()
}

#[test]
fn rows_written_by_earlier_builds_still_load() {
    let (_dir, store, id) = store_with(&legacy_rows());
    let loaded = load_transcript(&store, &id).unwrap();
    assert_eq!(as_json(&loaded), as_json(&expected_items()));
}

#[test]
fn what_this_build_writes_loads_back_unchanged() {
    let rows: Vec<(&str, Value)> = legacy_rows()
        .into_iter()
        .zip(expected_items())
        .map(|((kind, _), item)| (kind, serde_json::to_value(&item).unwrap()))
        .collect();
    let (_dir, store, id) = store_with(&rows);
    let loaded = load_transcript(&store, &id).unwrap();
    assert_eq!(as_json(&loaded), as_json(&expected_items()));
}

#[test]
fn bytes_are_written_as_base64() {
    let items = expected_items();
    let user = serde_json::to_value(&items[0]).unwrap();
    assert_eq!(user["User"]["attachments"][0]["data"], "iVBORw==");
    let reasoning = serde_json::to_value(&items[1]).unwrap();
    assert_eq!(
        reasoning["Assistant"]["Reasoning"]["replay"]["bytes"],
        "e30="
    );
}

#[test]
fn settings_written_by_earlier_builds_still_load() {
    // A session the app created before its first run names the placeholder model.
    let saved = json!({"model": "default", "instructions": null, "reasoning_effort": null});
    let settings: Settings = serde_json::from_value(saved).unwrap();
    assert_eq!(settings.model, "default");
}

#[test]
fn a_row_whose_kind_disagrees_with_its_payload_is_refused() {
    let (_dir, store, id) =
        store_with(&[("notice", json!({"User": {"text": "x", "attachments": []}}))]);
    assert!(load_transcript(&store, &id).is_err());
}

#[test]
fn a_compaction_marker_is_stored_in_its_pinned_shape() {
    use morgan_agent::agent::Compaction;
    let rows = [
        (
            "compaction",
            json!({"Compaction": {"through": 2, "summary": "Maya asked for the returns FAQ."}}),
        ),
        (
            "compaction",
            json!({"Compaction": {"through": 4, "summary": null}}),
        ),
    ];
    let (_dir, store, id) = store_with(&rows);
    let loaded = load_transcript(&store, &id).unwrap();
    assert_eq!(
        as_json(&loaded),
        rows.iter()
            .map(|(_, payload)| payload.clone())
            .collect::<Vec<_>>()
    );
    assert!(matches!(
        &loaded[1],
        Item::Compaction(Compaction {
            through: 4,
            summary: None
        })
    ));
}
