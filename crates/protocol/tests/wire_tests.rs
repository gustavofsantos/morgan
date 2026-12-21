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
        event: Box::new(Event {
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
            tasks: vec!["t".into()],
            addenda: vec!["a".into()],
            mailboxes: vec!["m".into()],
            projects: vec!["p".into()],
        }),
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

#[test]
fn addendum_round_trips_and_note_reads_without_addenda() {
    let addendum = Addendum {
        id: "a".into(),
        address: Address::addendum("a"),
        note_id: "n".into(),
        board_id: "b".into(),
        text: "branch feat/x".into(),
        author: Author::Agent {
            name: "Claude Code".into(),
        },
        created_at: 5,
        archived_at: None,
    };
    let value = serde_json::to_value(&addendum).unwrap();
    assert_eq!(value["address"], "morgan://addendum/a");
    assert_eq!(value["noteId"], "n");
    assert_eq!(value["createdAt"], 5);
    assert_eq!(serde_json::from_value::<Addendum>(value).unwrap(), addendum);
    let item = serde_json::to_value(Item::Addendum(addendum.clone())).unwrap();
    assert_eq!(item["kind"], "addendum");
    // A note stored before addenda existed still reads, with none.
    let note: Note = serde_json::from_value(json!({
        "id": "n", "address": "morgan://note/n", "boardId": "b", "text": "", "color": "yellow",
        "author": {"kind": "person"}, "x": 0, "y": 0, "w": 260, "h": 64, "z": 1, "column": null,
        "order": null, "originBoardId": null, "archivedAt": null
    }))
    .unwrap();
    assert!(note.addenda.is_empty());
    let command: Command =
        serde_json::from_value(json!({"cmd": "addAddendum", "args": {"note": "n", "text": "t"}}))
            .unwrap();
    assert_eq!(
        command,
        Command::AddAddendum {
            note: "n".into(),
            text: "t".into()
        }
    );
    let code = serde_json::to_value(ErrorCode::NotAuthor).unwrap();
    assert_eq!(code, "not_author");
}

/// The app's shell takes a command and sends it on to the daemon, so a patch must read the same after a
/// round trip: a colour change must not turn into "clear the member's own colour", nor a new arrow into
/// "remove the label".
#[test]
fn patches_keep_absent_fields_absent_when_sent_on() {
    let round = |value: serde_json::Value| -> Command {
        let command: Command = serde_json::from_value(value).unwrap();
        serde_json::from_value(serde_json::to_value(&command).unwrap()).unwrap()
    };
    let Command::UpdateNote { patch, .. } =
        round(json!({"cmd": "updateNote", "args": {"note": "n1", "patch": {"color": "green"}}}))
    else {
        panic!("not an updateNote");
    };
    assert_eq!(patch.color, Some(NoteColor::Green));
    assert_eq!(patch.own_color, None);
    let Command::UpdateNote { patch, .. } =
        round(json!({"cmd": "updateNote", "args": {"note": "n1", "patch": {"ownColor": null}}}))
    else {
        panic!("not an updateNote");
    };
    assert_eq!(patch.own_color, Some(None));
    let edge: EdgePatch = serde_json::from_value(json!({"arrow": "dois_lados"})).unwrap();
    let again: EdgePatch = serde_json::from_value(serde_json::to_value(&edge).unwrap()).unwrap();
    assert_eq!(again.label, None);
}

#[test]
fn a_note_stored_as_graphite_reads_as_white() {
    let old: morgan_protocol::NoteColor = serde_json::from_str("\"graphite\"").unwrap();
    assert_eq!(old, morgan_protocol::NoteColor::White);
    assert_eq!(serde_json::to_string(&old).unwrap(), "\"white\"");
}
