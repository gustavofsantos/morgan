//! The shared registry as an agent's tools: attribution, the default tool set, and errors that
//! come back as results the model can act on.

use morgan_agent::{
    agent::{ToolCall, ToolExecutor, ToolOutcome},
    registry_tools::RegistryTools,
};
use morgan_core::Store;
use morgan_tools::{AGENT_TOOLS, Actor};
use serde_json::{Value, json};

fn tools(actor: &str) -> (tempfile::TempDir, RegistryTools) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    (dir, RegistryTools::new(store, Actor::new(actor)))
}

async fn call(tools: &mut RegistryTools, name: &str, arguments: Value) -> ToolOutcome {
    let call = ToolCall {
        id: "call".into(),
        name: name.into(),
        arguments,
    };
    tools.execute(&call).await
}

fn success(outcome: ToolOutcome) -> Value {
    match outcome {
        ToolOutcome::Success(value) => value,
        ToolOutcome::Error(message) => panic!("expected success, got: {message}"),
    }
}

fn error(outcome: ToolOutcome) -> String {
    match outcome {
        ToolOutcome::Error(message) => message,
        ToolOutcome::Success(value) => panic!("expected an error, got: {value}"),
    }
}

#[tokio::test]
async fn the_model_is_offered_the_default_tool_set_with_schemas() {
    let (_dir, tools) = tools("Copy assistant");
    let mut names: Vec<_> = tools
        .definitions()
        .iter()
        .map(|t| t.name.as_str())
        .collect();
    let mut expected: Vec<_> = AGENT_TOOLS.to_vec();
    names.sort();
    expected.sort();
    assert_eq!(names, expected);
    assert!(
        tools
            .definitions()
            .iter()
            .all(|tool| tool.input_schema["type"] == "object")
    );
    assert!(
        names
            .iter()
            .all(|name| !name.starts_with("settings.") && !name.starts_with("session."))
    );
}

#[tokio::test]
async fn tools_run_with_the_session_as_actor() {
    let (_dir, mut tools) = tools("Copy assistant");
    let created = success(call(&mut tools, "node.create", json!({"kind":"doc","x":0,"y":0})).await);
    let id = created["content_id"].as_str().unwrap().to_owned();
    let read = success(call(&mut tools, "doc.read", json!({"doc_id": id})).await);
    let patched = success(
        call(
            &mut tools,
            "doc.patch",
            json!({"doc_id": id, "base_heads": read["heads"], "ops": [
                {"op":"insert","block_type":"paragraph","text":"Sale opens Friday"}
            ]}),
        )
        .await,
    );
    assert_eq!(patched["blocks"][0]["attrs"]["author"], "Copy assistant");
}

#[tokio::test]
async fn bad_arguments_and_refused_requests_come_back_as_errors_the_model_can_read() {
    let (_dir, mut tools) = tools("Copy assistant");
    let wrong_type = error(call(&mut tools, "board.read", json!({"board_id": 5})).await);
    assert!(wrong_type.starts_with("board.read: "), "{wrong_type}");
    assert!(wrong_type.contains("expected a string"), "{wrong_type}");
    assert!(wrong_type.contains("input schema"), "{wrong_type}");
    let missing = error(
        call(
            &mut tools,
            "node.move",
            json!({"node_id":"nope","x":1,"y":1}),
        )
        .await,
    );
    assert!(missing.contains("nope"), "{missing}");
    // The tool still works afterwards: a refused call never poisons the session.
    success(call(&mut tools, "board.read", json!({})).await);
}

#[tokio::test]
async fn tools_outside_the_set_are_not_callable() {
    let (_dir, mut tools) = tools("Copy assistant");
    for name in ["settings.update", "health", "session.create", "tag.create"] {
        let message = error(call(&mut tools, name, json!({})).await);
        assert_eq!(message, "tool not found", "{name}");
    }
}

#[tokio::test]
async fn a_patch_that_loses_to_a_newer_edit_carries_the_conflict_so_the_model_can_retry() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let mut tools = RegistryTools::new(Store::open(&path).unwrap(), Actor::new("Copy assistant"));

    let created = success(call(&mut tools, "node.create", json!({"kind":"doc","x":0,"y":0})).await);
    let doc = created["content_id"].as_str().unwrap().to_owned();
    let read = success(call(&mut tools, "doc.read", json!({"doc_id": doc})).await);
    let seeded = success(
        call(
            &mut tools,
            "doc.patch",
            json!({"doc_id": doc, "base_heads": read["heads"], "ops": [
                {"op":"insert","block_type":"paragraph","text":"Price: 12"}
            ]}),
        )
        .await,
    );
    let block = seeded["blocks"][0]["id"].as_str().unwrap().to_owned();
    let stale_heads = seeded["heads"].clone();

    // A person archives that block on their own connection after the agent read the document.
    let mut person = Store::open(&path).unwrap();
    person
        .edit_doc(&doc, None, |content| content.archive_block(&block))
        .unwrap();

    let outcome = call(
        &mut tools,
        "doc.patch",
        json!({"doc_id": doc, "base_heads": stale_heads, "ops": [
            {"op":"replace_text","block_id": block,"start":7,"end":9,"text":"14"}
        ]}),
    )
    .await;
    // The patch still merges, as every edit does, but the result says this edit lost: the model
    // learns which block, why and what to do, instead of believing its edit landed.
    let patched = success(outcome);
    let conflicts = patched["conflicts"]
        .as_array()
        .expect("a conflict is reported");
    assert_eq!(conflicts.len(), 1, "{patched}");
    assert_eq!(conflicts[0]["block_id"], block);
    let reason = conflicts[0]["reason"].as_str().unwrap();
    assert!(
        reason.contains("doc.read"),
        "the model is told to re-read: {reason}"
    );

    // Re-reading shows the current document, and a patch at the fresh heads goes through.
    let fresh = success(call(&mut tools, "doc.read", json!({"doc_id": doc})).await);
    assert_eq!(fresh["blocks"], json!([]));
    success(
        call(
            &mut tools,
            "doc.patch",
            json!({"doc_id": doc, "base_heads": fresh["heads"], "ops": [
                {"op":"insert","block_type":"paragraph","text":"Price: 14"}
            ]}),
        )
        .await,
    );
}

#[tokio::test]
async fn a_patch_that_merges_cleanly_reports_no_conflicts() {
    let (_dir, mut tools) = tools("Copy assistant");
    let created = success(call(&mut tools, "node.create", json!({"kind":"doc","x":0,"y":0})).await);
    let doc = created["content_id"].as_str().unwrap().to_owned();
    let read = success(call(&mut tools, "doc.read", json!({"doc_id": doc})).await);
    let patched = success(
        call(
            &mut tools,
            "doc.patch",
            json!({"doc_id": doc, "base_heads": read["heads"], "ops": [
                {"op":"insert","block_type":"paragraph","text":"Hello"}
            ]}),
        )
        .await,
    );
    assert!(patched.get("conflicts").is_none(), "{patched}");
}
