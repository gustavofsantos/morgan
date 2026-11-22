//! The shared registry without any transport: callers, allowlists and attribution.

use morgan_core::Store;
use morgan_tools::{AGENT_TOOLS, Actor, Caller, Registry, ToolError};
use serde_json::{Value, json};

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    (dir, store)
}

fn call(
    registry: &Registry,
    store: &mut Store,
    caller: &Caller,
    name: &str,
    arguments: Value,
) -> Result<Value, ToolError> {
    registry.call(store, caller, name, arguments)
}

#[test]
fn the_standard_registry_lists_every_tool_with_schemas() {
    let registry = Registry::standard();
    let caller = Caller::new(Actor::agent());
    let names: Vec<_> = registry.tools(&caller).map(|tool| tool.name()).collect();
    for expected in [
        "health",
        "board.read",
        "node.create",
        "doc.patch",
        "tag.apply",
        "tags.tree",
        "knowledge.search",
        "boards.list",
        "settings.read",
    ] {
        assert!(
            names.contains(&expected),
            "{expected} missing from {names:?}"
        );
    }
    let mut unique = names.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), names.len(), "tool names must be unique");
    for tool in registry.tools(&caller) {
        assert!(!tool.description().is_empty(), "{}", tool.name());
        assert_eq!(tool.input_schema()["type"], "object", "{}", tool.name());
        assert_eq!(tool.output_schema()["type"], "object", "{}", tool.name());
    }
}

#[test]
fn an_allowlist_hides_and_refuses_everything_else() {
    let registry = Registry::standard();
    let (_dir, mut store) = store();
    let caller = Caller::new(Actor::new("Reader")).allow(["board.read", "health"]);

    let names: Vec<_> = registry.tools(&caller).map(|tool| tool.name()).collect();
    assert_eq!(names.len(), 2);
    assert!(caller.permits("health") && !caller.permits("node.move"));

    let health = call(&registry, &mut store, &caller, "health", json!({})).unwrap();
    assert!(health["schema_version"].is_i64());
    let refused = call(
        &registry,
        &mut store,
        &caller,
        "postit.create",
        json!({"x":0,"y":0,"text":"nope"}),
    );
    assert_eq!(refused, Err(ToolError::Unknown("tool not found".into())));
    // Refusing a call must not touch the store.
    let board = call(&registry, &mut store, &caller, "board.read", json!({})).unwrap();
    assert!(
        board["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .all(|node| node["text"] != "nope"),
        "{board}"
    );
}

#[test]
fn an_unknown_tool_and_bad_arguments_are_told_apart() {
    let registry = Registry::standard();
    let (_dir, mut store) = store();
    let caller = Caller::new(Actor::agent());

    assert!(matches!(
        call(&registry, &mut store, &caller, "no.such", json!({})),
        Err(ToolError::Unknown(_))
    ));
    let wrong_type = call(
        &registry,
        &mut store,
        &caller,
        "board.read",
        json!({"board_id":5}),
    );
    assert!(
        matches!(wrong_type, Err(ToolError::InvalidArguments(_))),
        "{wrong_type:?}"
    );
    let refused = call(
        &registry,
        &mut store,
        &caller,
        "node.move",
        json!({"node_id":"missing","x":1,"y":1}),
    );
    assert!(
        matches!(refused, Err(ToolError::InvalidParams(_))),
        "{refused:?}"
    );
    // Missing arguments read as an empty object, so no-argument tools take either form.
    assert!(call(&registry, &mut store, &caller, "health", Value::Null).is_ok());
}

#[test]
fn doc_edits_are_attributed_to_the_calling_actor_unless_the_call_names_an_author() {
    let registry = Registry::standard();
    let (_dir, mut store) = store();
    let maya = Caller::new(Actor::new("Maya's agent"));

    let created = call(
        &registry,
        &mut store,
        &maya,
        "node.create",
        json!({"kind":"doc","x":0,"y":0}),
    )
    .unwrap();
    let id = created["content_id"].as_str().unwrap().to_owned();
    let read = call(
        &registry,
        &mut store,
        &maya,
        "doc.read",
        json!({"doc_id":id}),
    )
    .unwrap();
    let patched = call(
        &registry,
        &mut store,
        &maya,
        "doc.patch",
        json!({"doc_id":id,"base_heads":read["heads"],"ops":[
            {"op":"insert","block_type":"paragraph","text":"First"}
        ]}),
    )
    .unwrap();
    assert_eq!(patched["blocks"][0]["attrs"]["author"], "Maya's agent");

    let explicit = call(
        &registry,
        &mut store,
        &maya,
        "doc.patch",
        json!({"doc_id":id,"author":"Jun","base_heads":patched["heads"],"ops":[
            {"op":"insert","block_type":"paragraph","text":"Second"}
        ]}),
    )
    .unwrap();
    let author_of = |text: &str| {
        explicit["blocks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|block| block["text"] == text)
            .map(|block| block["attrs"]["author"].clone())
    };
    assert_eq!(author_of("Second"), Some(json!("Jun")));
    assert_eq!(author_of("First"), Some(json!("Maya's agent")));
}

#[test]
fn the_agent_tool_set_names_real_tools_and_leaves_out_settings_and_session_tools() {
    let registry = Registry::standard();
    let everyone = Caller::new(Actor::agent());
    for name in AGENT_TOOLS {
        assert!(
            registry.tool(&everyone, name).is_some(),
            "{name} is not registered"
        );
    }
    let agent = Caller::new(Actor::new("Copy assistant")).allow(AGENT_TOOLS.iter().copied());
    let listed: Vec<_> = registry.tools(&agent).map(|tool| tool.name()).collect();
    assert_eq!(listed.len(), AGENT_TOOLS.len());
    for name in &listed {
        assert!(
            !name.starts_with("settings.") && !name.starts_with("session.") && *name != "health",
            "{name} must not reach in-app agents"
        );
    }
}

#[test]
fn a_session_actor_writes_under_its_session_actor_and_records_its_turn_heads() {
    let registry = Registry::standard();
    let (_dir, mut store) = store();
    let session = "0198c1a2-7b3d-7c1e-8f00-1234567890ab";
    let agent = Caller::new(Actor::session_turn("Copy assistant", session, 3));

    let created = call(
        &registry,
        &mut store,
        &agent,
        "node.create",
        json!({"kind":"doc","x":0,"y":0}),
    )
    .unwrap();
    let id = created["content_id"].as_str().unwrap().to_owned();
    let read = call(
        &registry,
        &mut store,
        &agent,
        "doc.read",
        json!({"doc_id":id}),
    )
    .unwrap();
    call(
        &registry,
        &mut store,
        &agent,
        "doc.patch",
        json!({"doc_id":id,"base_heads":read["heads"],"ops":[
            {"op":"insert","block_type":"paragraph","text":"First"}
        ]}),
    )
    .unwrap();

    let changes = store.change_authors(&id).unwrap();
    assert!(!changes.is_empty());
    let message = format!("session:{session} turn:3");
    assert!(
        changes
            .iter()
            .all(|c| c.message.as_deref() == Some(message.as_str()))
    );
    let heads = store.turn_heads(session, 3).unwrap();
    assert!(
        heads
            .iter()
            .any(|h| h.doc_id == id && !h.heads_after.is_empty())
    );
}

#[test]
fn claude_code_writes_under_its_own_actor_not_a_sessions() {
    let registry = Registry::standard();
    let (_dir, mut store) = store();
    let mcp = Caller::new(Actor::claude_code());
    let session = Caller::new(Actor::session_turn(
        "Agent",
        "0198c1a2-7b3d-7c1e-8f00-1234567890ab",
        1,
    ));

    let mut ids = Vec::new();
    for caller in [&mcp, &session] {
        let created = call(
            &registry,
            &mut store,
            caller,
            "node.create",
            json!({"kind":"doc","x":0,"y":0}),
        )
        .unwrap();
        ids.push(created["content_id"].as_str().unwrap().to_owned());
    }
    let authored = |id: &str| store.change_authors(id).unwrap().remove(0);
    let (from_mcp, from_session) = (authored(&ids[0]), authored(&ids[1]));
    assert_eq!(from_mcp.message.as_deref(), Some("mcp:claude-code"));
    assert_ne!(from_mcp.actor, from_session.actor);
    assert!(
        store
            .turn_heads("0198c1a2-7b3d-7c1e-8f00-1234567890ab", 1)
            .unwrap()
            .iter()
            .all(|h| h.doc_id != ids[0])
    );
}

#[test]
fn session_revert_turn_undoes_a_session_turn_and_stays_away_from_in_app_agents() {
    let registry = Registry::standard();
    let (_dir, mut store) = store();
    let session = "0198c1a2-7b3d-7c1e-8f00-1234567890ab";
    let agent = Caller::new(Actor::session_turn("Agent", session, 1));
    let created = call(
        &registry,
        &mut store,
        &agent,
        "node.create",
        json!({"kind":"doc","x":0,"y":0}),
    )
    .unwrap();
    let id = created["content_id"].as_str().unwrap().to_owned();
    let read = call(
        &registry,
        &mut store,
        &agent,
        "doc.read",
        json!({"doc_id":id}),
    )
    .unwrap();
    call(
        &registry,
        &mut store,
        &agent,
        "doc.patch",
        json!({"doc_id":id,"base_heads":read["heads"],"ops":[{"op":"insert","block_type":"paragraph","text":"First"}]}),
    )
    .unwrap();

    let person = Caller::new(Actor::claude_code());
    let report = call(
        &registry,
        &mut store,
        &person,
        "session.revert_turn",
        json!({"session_id":session,"turn":1}),
    )
    .unwrap();
    assert_eq!(report["turn"], 1);
    assert!(report["skipped"].as_array().unwrap().is_empty());
    assert!(
        registry
            .tool(
                &agent.clone().allow(AGENT_TOOLS.iter().copied()),
                "session.revert_turn"
            )
            .is_none()
    );
}
