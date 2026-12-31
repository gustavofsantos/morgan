use morgan_issues_model::{
    Auth, Command, ErrorCode, ItemColor, ItemDraft, ItemKind, ItemPatch, ProjectColor, Read, Reply,
    Whiteboard, WhiteboardItem, WhiteboardLink, WhiteboardWrite, Write,
};

use crate::support::{Tracker, wait_minutes};

fn board(write: WhiteboardWrite) -> Write {
    Write::Whiteboard(write)
}

fn add(kind: ItemKind, text: &str) -> Write {
    board(WhiteboardWrite::AddItem {
        whiteboard: "plan".into(),
        item: ItemDraft {
            kind,
            text: text.into(),
            ..ItemDraft::default()
        },
    })
}

fn connect(from: &str, to: &str) -> Write {
    board(WhiteboardWrite::Connect {
        whiteboard: "plan".into(),
        from: from.into(),
        to: to.into(),
    })
}

fn with_plan() -> Tracker {
    let mut tracker = Tracker::new();
    let create = WhiteboardWrite::Create {
        name: "Plan".into(),
    };
    tracker.done(Auth::Owner, board(create));
    tracker
}

fn shown(tracker: &mut Tracker) -> Whiteboard {
    let reply = tracker
        .0
        .run(Command::Read(Read::Whiteboard("plan".into())));
    let Reply::Whiteboard(found) = reply else {
        panic!("no whiteboard: {reply:?}")
    };
    *found
}

fn refused(reply: &Reply) -> ErrorCode {
    let Reply::Failed(failure) = reply else {
        panic!("not refused: {reply:?}")
    };
    failure.code
}

#[test]
fn what_is_added_goes_under_what_is_there_with_an_id_never_given_again() {
    let mut tracker = with_plan();
    tracker.done(Auth::Owner, add(ItemKind::Box, "Me"));
    tracker.done(Auth::Owner, add(ItemKind::Note, "Why?"));
    let remove = WhiteboardWrite::RemoveItem {
        whiteboard: "plan".into(),
        item: "n2".into(),
    };
    tracker.done(Auth::Owner, board(remove));
    let said = tracker.done(Auth::Owner, add(ItemKind::Text, "Title"));
    assert_eq!(said, "Added text t3");
    let items = shown(&mut tracker).items;
    assert_eq!((items[0].x, items[0].y), (0, 0));
    assert_eq!((items[1].x, items[1].y), (0, 114));
    assert_eq!(items[0].color, ItemColor::White);
}

#[test]
fn an_item_changes_only_where_asked_and_stays_a_sensible_size() {
    let mut tracker = with_plan();
    tracker.done(Auth::Owner, add(ItemKind::Box, ""));
    let patch = ItemPatch {
        text: Some("Named".into()),
        color: Some(ItemColor::Blue),
        at: Some((-40, 999_999)),
        size: Some((1, 100)),
    };
    let edit = WhiteboardWrite::EditItem {
        whiteboard: "plan".into(),
        item: "b1".into(),
        patch,
    };
    tracker.done(Auth::Owner, board(edit));
    let item = shown(&mut tracker).items.remove(0);
    assert_eq!((item.text.as_str(), item.color), ("Named", ItemColor::Blue));
    assert_eq!((item.x, item.y), (-40, 100_000));
    assert_eq!((item.width, item.height), (40, 100));
    let empty = tracker.write(Auth::Owner, add(ItemKind::Note, "  "));
    assert_eq!(refused(&empty), ErrorCode::Invalid);
    tracker.done(Auth::Owner, add(ItemKind::Note, "Kept"));
    let emptied = board(WhiteboardWrite::EditItem {
        whiteboard: "plan".into(),
        item: "n2".into(),
        patch: ItemPatch {
            text: Some(" ".into()),
            ..ItemPatch::default()
        },
    });
    let reply = tracker.write(Auth::Owner, emptied);
    assert_eq!(refused(&reply), ErrorCode::Invalid);
}

#[test]
fn arrows_join_two_boxes_once_and_go_with_them() {
    let mut tracker = with_plan();
    for (kind, text) in [
        (ItemKind::Box, "a"),
        (ItemKind::Box, "b"),
        (ItemKind::Note, "c"),
    ] {
        tracker.done(Auth::Owner, add(kind, text));
    }
    tracker.done(Auth::Owner, connect("b1", "b2"));
    for (from, to) in [("b1", "b2"), ("b1", "b1"), ("b1", "n3"), ("b1", "b9")] {
        let reply = tracker.write(Auth::Owner, connect(from, to));
        assert_eq!(refused(&reply), ErrorCode::Invalid, "{from} {to}");
    }
    let apart = || {
        board(WhiteboardWrite::Disconnect {
            whiteboard: "plan".into(),
            from: "b1".into(),
            to: "b2".into(),
        })
    };
    tracker.done(Auth::Owner, apart());
    let gone = tracker.write(Auth::Owner, apart());
    assert_eq!(refused(&gone), ErrorCode::Invalid);
    tracker.done(Auth::Owner, connect("b1", "b2"));
    let remove = WhiteboardWrite::RemoveItem {
        whiteboard: "plan".into(),
        item: "b2".into(),
    };
    tracker.done(Auth::Owner, board(remove));
    assert_eq!(shown(&mut tracker).links, []);
}

#[test]
fn an_agent_writes_what_is_on_the_whiteboard_of_its_token_and_nothing_else() {
    let mut tracker = with_plan();
    let on_it = tracker.token("planner", "mi://whiteboard/plan");
    wait_minutes(9);
    tracker.done(on_it.clone(), add(ItemKind::Note, "Mine"));
    wait_minutes(9);
    tracker.done(on_it.clone(), add(ItemKind::Note, "Still mine"));
    // Asked for now, so that it is refused for its board and not for being old.
    let on_tasks = tracker.token("fixer", "tasks");
    let outside = tracker.write(on_tasks, add(ItemKind::Note, "No"));
    assert_eq!(refused(&outside), ErrorCode::Denied);
    for write in [
        WhiteboardWrite::Create {
            name: "More".into(),
        },
        WhiteboardWrite::Remove("plan".into()),
        WhiteboardWrite::Edit {
            whiteboard: "plan".into(),
            name: Some("Other".into()),
            projects: None,
        },
    ] {
        let reply = tracker.write(on_it.clone(), board(write));
        assert_eq!(refused(&reply), ErrorCode::Denied);
    }
    let card = tracker.write(on_it, crate::support::issue("No"));
    assert_eq!(refused(&card), ErrorCode::Denied);
}

#[test]
fn a_whiteboard_is_about_projects_until_they_are_gone() {
    let mut tracker = with_plan();
    let project = Write::CreateProject {
        name: "Web".into(),
        color: ProjectColor::default(),
    };
    tracker.done(Auth::Owner, project);
    let edit = |name: Option<&str>, projects: &str| {
        board(WhiteboardWrite::Edit {
            whiteboard: "plan".into(),
            name: name.map(str::to_owned),
            projects: Some(vec![projects.into(), projects.into()]),
        })
    };
    let unknown = tracker.write(Auth::Owner, edit(None, "nope"));
    assert_eq!(refused(&unknown), ErrorCode::Invalid);
    tracker.done(Auth::Owner, edit(Some("Release"), "web"));
    assert_eq!(shown(&mut tracker).projects, ["web"]);
    let Reply::Whiteboards(all) = tracker.0.run(Command::Read(Read::Whiteboards)) else {
        panic!("no list")
    };
    assert_eq!(all[0].name, "Release");
    tracker.done(Auth::Owner, Write::RemoveProject("web".into()));
    assert_eq!(shown(&mut tracker).projects, Vec::<String>::new());
    tracker.done(Auth::Owner, board(WhiteboardWrite::Remove("plan".into())));
    let reply = tracker
        .0
        .run(Command::Read(Read::Whiteboard("plan".into())));
    assert_eq!(refused(&reply), ErrorCode::NotFound);
}

#[test]
fn a_token_ends_with_its_whiteboard_and_not_with_another_change() {
    let mut tracker = with_plan();
    let on_it = tracker.token("planner", "mi://whiteboard/plan");
    tracker.done(on_it.clone(), add(ItemKind::Note, "Mine"));
    tracker.done(Auth::Owner, board(WhiteboardWrite::Remove("plan".into())));
    let create = WhiteboardWrite::Create {
        name: "Plan".into(),
    };
    tracker.done(Auth::Owner, board(create));
    let reply = tracker.write(on_it, add(ItemKind::Note, "Old token"));
    assert_eq!(refused(&reply), ErrorCode::Denied);
}

#[test]
fn only_the_arrows_named_or_left_without_an_end_go() {
    let mut tracker = with_plan();
    assert_eq!(shown(&mut tracker).name, "Plan");
    for text in ["a", "b", "c", "d"] {
        tracker.done(Auth::Owner, add(ItemKind::Box, text));
    }
    for (from, to) in [("b1", "b2"), ("b1", "b3"), ("b4", "b3"), ("b4", "b2")] {
        tracker.done(Auth::Owner, connect(from, to));
    }
    let apart = WhiteboardWrite::Disconnect {
        whiteboard: "plan".into(),
        from: "b1".into(),
        to: "b3".into(),
    };
    tracker.done(Auth::Owner, board(apart));
    assert_eq!(arrows(&mut tracker), ["b1 b2", "b4 b3", "b4 b2"]);
    let remove = WhiteboardWrite::RemoveItem {
        whiteboard: "plan".into(),
        item: "b1".into(),
    };
    tracker.done(Auth::Owner, board(remove));
    assert_eq!(arrows(&mut tracker), ["b4 b3", "b4 b2"]);
}

fn arrows(tracker: &mut Tracker) -> Vec<String> {
    let links = shown(tracker).links.into_iter();
    links
        .map(|link| format!("{} {}", link.from, link.to))
        .collect()
}

#[test]
fn what_was_removed_comes_back_as_it_was_and_nothing_else_does() {
    let mut tracker = with_plan();
    for text in ["a", "b", "c"] {
        tracker.done(Auth::Owner, add(ItemKind::Box, text));
    }
    tracker.done(Auth::Owner, connect("b1", "b2"));
    tracker.done(Auth::Owner, connect("b3", "b1"));
    let before = shown(&mut tracker);
    let gone = before.items[0].clone();
    let remove = WhiteboardWrite::RemoveItem {
        whiteboard: "plan".into(),
        item: "b1".into(),
    };
    tracker.done(Auth::Owner, board(remove));
    let restore = |item: WhiteboardItem, links: &[WhiteboardLink]| {
        board(WhiteboardWrite::RestoreItem {
            whiteboard: "plan".into(),
            item,
            links: links.to_vec(),
        })
    };
    let agent = tracker.token("planner", "mi://whiteboard/plan");
    let reply = tracker.write(agent, restore(gone.clone(), &before.links));
    assert_eq!(refused(&reply), ErrorCode::Denied);
    for id in ["b2", "b4", "b0", "n1", "b"] {
        let other = WhiteboardItem {
            id: id.into(),
            ..gone.clone()
        };
        let reply = tracker.write(Auth::Owner, restore(other, &[]));
        assert_eq!(refused(&reply), ErrorCode::Invalid, "{id}");
    }
    let strange = [("b2", "b3"), ("b1", "b1"), ("b1", "b9")].map(|(from, to)| WhiteboardLink {
        from: from.into(),
        to: to.into(),
    });
    let links = [before.links.as_slice(), &before.links, &strange].concat();
    tracker.done(Auth::Owner, restore(gone.clone(), &links));
    let after = shown(&mut tracker);
    assert_eq!(after.links, before.links);
    assert_eq!(after.items.last(), Some(&gone));
    let again = WhiteboardWrite::RemoveItem {
        whiteboard: "plan".into(),
        item: "b1".into(),
    };
    tracker.done(Auth::Owner, board(again));
    let wild = WhiteboardItem {
        x: 999_999,
        y: -999_999,
        width: 1,
        height: 9_999,
        text: "  a  ".into(),
        ..gone
    };
    tracker.done(Auth::Owner, restore(wild, &[]));
    let back = shown(&mut tracker).items.pop().map(|item| {
        let place = (item.x, item.y, item.width, item.height);
        (place, item.text)
    });
    assert_eq!(back, Some(((100_000, -100_000, 40, 4_000), "a".into())));
}

#[test]
fn a_text_grows_with_what_it_says_and_what_follows_goes_under_it() {
    let mut tracker = with_plan();
    let long = "a".repeat(60);
    tracker.done(Auth::Owner, add(ItemKind::Text, &long));
    tracker.done(Auth::Owner, add(ItemKind::Note, "under"));
    let items = shown(&mut tracker).items;
    assert_eq!((items[0].height, items[1].y), (92, 116));
    let edit = WhiteboardWrite::EditItem {
        whiteboard: "plan".into(),
        item: "t1".into(),
        patch: ItemPatch {
            text: Some("one\n\nthree\nfour".into()),
            ..ItemPatch::default()
        },
    };
    tracker.done(Auth::Owner, board(edit));
    assert_eq!(shown(&mut tracker).items[0].height, 120);
    assert_eq!(ItemKind::Box.size_holding(&long), ItemKind::Box.size());
    assert_eq!(ItemKind::Text.size_holding("a"), (240, 40));
}

#[test]
fn a_box_keeps_its_size_whatever_it_says() {
    let mut tracker = with_plan();
    tracker.done(Auth::Owner, add(ItemKind::Box, "a"));
    let patch = |patch: ItemPatch| {
        board(WhiteboardWrite::EditItem {
            whiteboard: "plan".into(),
            item: "b1".into(),
            patch,
        })
    };
    let sized = ItemPatch {
        size: Some((300, 200)),
        ..ItemPatch::default()
    };
    tracker.done(Auth::Owner, patch(sized));
    let named = ItemPatch {
        text: Some("a".repeat(500)),
        ..ItemPatch::default()
    };
    tracker.done(Auth::Owner, patch(named));
    assert_eq!(shown(&mut tracker).items[0].height, 200);
}
