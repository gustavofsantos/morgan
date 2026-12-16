use morgan_protocol::*;
use serde_json::json;

#[test]
fn a_request_is_flat() {
    let request = Request {
        id: 7,
        command: Command::CreateBoard {
            title: "Lançamento".into(),
            layout: Layout::Whiteboard,
        },
    };
    let value = serde_json::to_value(&request).unwrap();
    assert_eq!(
        value,
        json!({"id": 7, "cmd": "createBoard", "args": {"title": "Lançamento", "layout": "whiteboard"}})
    );
    let back: Request = serde_json::from_value(value).unwrap();
    assert_eq!(back, request);
    let list: Request = serde_json::from_value(json!({"id": 1, "cmd": "listBoards"})).unwrap();
    assert_eq!(list.command, Command::ListBoards);
}

#[test]
fn replies_and_events_are_tagged() {
    let ok = ServerMessage::Reply {
        id: 1,
        outcome: Outcome::Ok(json!([])),
    };
    assert_eq!(
        serde_json::to_value(&ok).unwrap(),
        json!({"type": "reply", "id": 1, "ok": []})
    );
    let error = ServerMessage::Reply {
        id: 2,
        outcome: Outcome::Error(ErrorBody {
            code: ErrorCode::NotFound,
            message: "no".into(),
        }),
    };
    assert_eq!(
        serde_json::to_value(&error).unwrap(),
        json!({"type": "reply", "id": 2, "error": {"code": "not_found", "message": "no"}})
    );
    let event = ServerMessage::Event {
        event: Event {
            seq: 3,
            change: Change {
                id: "c".into(),
                address: Address::change("c"),
                author: Author::Agent {
                    name: "Claude Code".into(),
                },
                connection: None,
                started_at: 0,
                reverts: None,
                work: None,
            },
            boards: vec!["b".into()],
            notes: vec!["n".into()],
            lines: vec!["l".into()],
        },
    };
    let text = serde_json::to_string(&event).unwrap();
    assert!(text.contains(r#""type":"event""#));
    assert!(text.contains(r#""kind":"agent""#));
    assert_eq!(serde_json::from_str::<ServerMessage>(&text).unwrap(), event);
}

#[test]
fn hello_and_welcome() {
    let hello = Hello {
        protocol: PROTOCOL_VERSION,
        version: VERSION.into(),
        client: ClientKind::Mcp,
    };
    let text = serde_json::to_string(&hello).unwrap();
    assert!(text.contains(r#""client":"mcp""#));
    let welcome: Welcome =
        serde_json::from_value(json!({"welcome": "refused", "message": "Atualize o Morgan"}))
            .unwrap();
    assert_eq!(
        welcome,
        Welcome::Refused {
            message: "Atualize o Morgan".into()
        }
    );
    let patch: NotePatch = serde_json::from_value(json!({"text": "oi"})).unwrap();
    assert_eq!(patch.text.as_deref(), Some("oi"));
    assert_eq!(patch.x, None);
    let init: NoteInit = serde_json::from_value(json!({"x": 10.0})).unwrap();
    assert_eq!(init.x, 10.0);
    assert_eq!(NoteColor::default(), NoteColor::Yellow);
    assert_eq!(Layout::default(), Layout::Whiteboard);
}
