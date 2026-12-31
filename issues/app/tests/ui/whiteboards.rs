//! Whiteboards: making one, writing on it, moving, joining, colouring and deleting.

use gpui_kit::TestAppContext;
use morgan_issues_model::{ItemColor, Read, Reply, Whiteboard, WhiteboardWrite, Write};

use crate::support::{App, Memory, tracker};

fn shown(memory: &Memory) -> Whiteboard {
    let reply = memory.read(Read::Whiteboard("plan".to_owned()));
    let Reply::Whiteboard(found) = reply else {
        panic!("no whiteboard: {reply:?}")
    };
    *found
}

fn create(memory: &Memory) {
    memory.owner(Write::Whiteboard(WhiteboardWrite::Create {
        name: "Plan".to_owned(),
    }));
}

#[gpui_kit::test]
fn a_whiteboard_is_created_from_the_list_and_opens(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    app.click("whiteboards-row");
    app.click("new-whiteboard");
    app.input("Plan");
    app.click("create-whiteboard");
    app.wait();
    assert!(app.shows("wb-canvas"));
    assert_eq!(shown(&memory).name, "Plan");
}

#[gpui_kit::test]
fn what_a_tool_places_is_typed_on_and_kept(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    app.click("whiteboards-row");
    app.click("whiteboard-plan");
    app.click("wb-tool-note");
    app.click("wb-canvas");
    app.input("Why now?");
    app.keys("escape");
    app.wait();
    let board = shown(&memory);
    assert_eq!(board.items.len(), 1);
    assert_eq!(board.items[0].text, "Why now?");
    // A note left empty is not made.
    app.click("wb-tool-note");
    app.click("wb-canvas");
    app.keys("escape");
    app.wait();
    assert_eq!(shown(&memory).items.len(), 1);
}

#[gpui_kit::test]
fn a_chosen_item_is_coloured_moved_joined_and_removed(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    for (at, text) in [((0, 0), "Me"), ((400, 0), "You")] {
        memory.owner(Write::Whiteboard(WhiteboardWrite::AddItem {
            whiteboard: "plan".to_owned(),
            item: morgan_issues_model::ItemDraft {
                text: text.to_owned(),
                at: Some(at),
                ..Default::default()
            },
        }));
    }
    let mut app = App::open(&memory, cx);
    app.click("whiteboards-row");
    app.click("whiteboard-plan");
    app.click("wb-item-b1");
    app.click("wb-color-blue");
    app.wait();
    assert_eq!(shown(&memory).items[0].color, ItemColor::Blue);
    app.drag("wb-connect", "wb-item-b2");
    app.wait();
    assert_eq!(shown(&memory).links.len(), 1);
    app.drag("wb-item-b1", "wb-tool-note");
    app.wait();
    let moved = shown(&memory).items.remove(0);
    assert!(moved.y > 0, "not moved: {moved:?}");
    app.click("wb-item-b2");
    app.keys("delete");
    app.wait();
    let board = shown(&memory);
    assert_eq!((board.items.len(), board.links.len()), (1, 0));
    app.click("undo-delete");
    app.wait();
    let board = shown(&memory);
    assert_eq!((board.items.len(), board.links.len()), (2, 1));
}

#[gpui_kit::test]
fn a_whiteboard_is_renamed_and_deleted_from_its_menu(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    app.click("whiteboards-row");
    app.click("whiteboard-plan");
    app.more(1);
    // Select all has its own keys on each system.
    app.keys(if cfg!(target_os = "macos") {
        "cmd-a"
    } else {
        "ctrl-a"
    });
    app.input("Release");
    app.click("rename-whiteboard");
    app.wait();
    assert_eq!(shown(&memory).name, "Release");
    app.more(3);
    app.confirm("delete-whiteboard");
    let reply = memory.read(Read::Whiteboards);
    assert!(matches!(reply, Reply::Whiteboards(all) if all.is_empty()));
    assert!(app.shows("new-whiteboard"));
}
