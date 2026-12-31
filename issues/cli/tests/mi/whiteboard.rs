//! An agent reading a whiteboard and writing on it through `mi`.

use std::path::Path;

use morgan_issues_client::Client;
use morgan_issues_model::{Auth, Command, WhiteboardWrite, Write};

use crate::support::Mi;

#[test]
fn an_agent_draws_on_a_whiteboard_of_the_owner() {
    let mi = Mi::new();
    assert!(mi.ok(&["whiteboard", "list"]).contains("no whiteboards"));
    let program = Path::new(env!("CARGO_BIN_EXE_mi"));
    let mut client = Client::connect(mi.dir(), program).unwrap();
    let create = Write::Whiteboard(WhiteboardWrite::Create {
        name: "How it flows".to_owned(),
    });
    client.send(Command::Write(Auth::Owner, create)).unwrap();
    let edit = Write::Whiteboard(WhiteboardWrite::Edit {
        whiteboard: "how-it-flows".to_owned(),
        name: None,
        projects: Some(Vec::new()),
    });
    client.send(Command::Write(Auth::Owner, edit)).unwrap();
    assert!(
        mi.ok(&["whiteboard", "list"])
            .contains("how-it-flows (How it flows)")
    );

    let id = "how-it-flows";
    let token = mi.token("planner", "mi://whiteboard/how-it-flows");
    let with = |line: &[&str]| {
        let mut line = line.to_vec();
        line.extend(["--token", &token]);
        mi.ok(&line)
    };
    with(&["whiteboard", "box", id, "Me", "--color", "yellow"]);
    with(&["whiteboard", "box", "mi://whiteboard/how-it-flows", "Agent"]);
    with(&["whiteboard", "note", id, "who starts it?"]);
    with(&["whiteboard", "text", id, "Title"]);
    with(&["whiteboard", "connect", id, "b1", "b2"]);
    with(&["whiteboard", "edit", id, "b2", "--text", "The agent"]);
    let shown = mi.ok(&["whiteboard", "show", id]);
    for line in [
        "box b1 yellow: Me",
        "box b2 white: The agent",
        "note n3 yellow: who starts it?",
        "text t4 white: Title",
        "b1 -> b2",
    ] {
        assert!(shown.contains(line), "{line}: {shown}");
    }
    with(&["whiteboard", "disconnect", id, "b1", "b2"]);
    with(&["whiteboard", "remove", id, "n3"]);
    let shown = mi.ok(&["whiteboard", "show", id]);
    assert!(!shown.contains("n3") && !shown.contains("->"), "{shown}");

    let without = mi.refused(&["whiteboard", "box", id, "No token"]);
    assert!(without.contains("needs a token"), "{without}");
    let wrong = mi.refused(&["whiteboard", "box", id, "x", "--color", "red"]);
    assert!(wrong.contains("not a colour"), "{wrong}");
}
