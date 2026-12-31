//! Whiteboards: making one, writing on it, moving, joining, colouring and deleting.

use std::sync::atomic::Ordering;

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

fn add(text: &str, at: (i32, i32)) -> Write {
    Write::Whiteboard(WhiteboardWrite::AddItem {
        whiteboard: "plan".to_owned(),
        item: morgan_issues_model::ItemDraft {
            text: text.to_owned(),
            at: Some(at),
            ..Default::default()
        },
    })
}

fn create(memory: &Memory) {
    memory.owner(Write::Whiteboard(WhiteboardWrite::Create {
        name: "Plan".to_owned(),
    }));
}

/// In the window that has the keyboard, typing on a new note of the whiteboard.
fn typing_a_note(app: &mut App<'_>) {
    app.activate();
    app.click("whiteboards-row");
    app.click("whiteboard-plan");
    app.click("wb-tool-note");
    app.click("wb-canvas");
    app.input("Why now?");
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
        memory.owner(add(text, at));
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
    assert!(!app.shows("undo-delete"), "the offer stays");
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

#[gpui_kit::test]
fn a_dialog_opened_while_typing_keeps_the_keyboard(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    app.click("new-issue");
    app.input("Ask about it");
    app.click("create-issue");
    app.wait();
    assert_eq!(shown(&memory).items[0].text, "Why now?");
    let cards = memory.board("tasks").columns.into_iter();
    assert!(
        cards
            .flat_map(|column| column.cards)
            .any(|card| card.title == "Ask about it")
    );
}

#[gpui_kit::test]
fn a_dialog_closed_without_a_choice_leaves_the_shortcuts_working(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    app.click("new-issue");
    app.keys("escape");
    app.wait();
    app.keys(if cfg!(target_os = "macos") {
        "cmd-n"
    } else {
        "ctrl-n"
    });
    app.wait();
    assert!(app.shows("create-issue"));
}

#[gpui_kit::test]
fn an_item_is_sized_and_what_is_typed_outlives_its_removal(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    memory.owner(add("Me", (0, 0)));
    memory.owner(Write::Whiteboard(WhiteboardWrite::AddItem {
        whiteboard: "plan".to_owned(),
        item: morgan_issues_model::ItemDraft {
            kind: morgan_issues_model::ItemKind::Note,
            text: "Why?".to_owned(),
            at: Some((400, 0)),
            ..Default::default()
        },
    }));
    let mut app = App::open(&memory, cx);
    app.click("whiteboards-row");
    app.click("whiteboard-plan");
    app.click("wb-item-b1");
    app.drag("wb-resize", "wb-tool-note");
    app.wait();
    let sized = shown(&memory).items.remove(0);
    assert!(
        sized.width > 200 && sized.height > 90,
        "not sized: {sized:?}"
    );
    app.click("wb-item-n2");
    app.click("wb-item-n2");
    app.input("Still ");
    memory.owner(Write::Whiteboard(WhiteboardWrite::RemoveItem {
        whiteboard: "plan".to_owned(),
        item: "n2".to_owned(),
    }));
    app.wait();
    app.keys("escape");
    app.wait();
    let notes = shown(&memory).items.into_iter();
    let texts: Vec<_> = notes.map(|item| item.text).collect();
    assert!(texts.iter().any(|text| text.contains("Still")), "{texts:?}");
}

#[gpui_kit::test]
fn closing_the_window_keeps_what_is_being_typed(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    assert!(app.cx.simulate_close());
    assert_eq!(shown(&memory).items[0].text, "Why now?");
    app.close();
}

#[gpui_kit::test]
fn a_text_that_cannot_be_kept_holds_the_window_open_once(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    memory.owner(Write::Whiteboard(WhiteboardWrite::Remove(
        "plan".to_owned(),
    )));
    assert!(!app.cx.simulate_close());
    assert!(app.cx.simulate_close());
    app.close();
}

#[gpui_kit::test]
fn a_text_refused_after_the_warning_stays_in_its_editor(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    memory.3.store(true, Ordering::Relaxed);
    assert!(!app.cx.simulate_close());
    app.keys("escape");
    app.wait();
    memory.3.store(false, Ordering::Relaxed);
    app.keys("escape");
    app.wait();
    assert_eq!(shown(&memory).items[0].text, "Why now?");
    app.close();
}

#[gpui_kit::test]
fn the_board_is_zoomed_by_its_buttons_and_keys(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    memory.owner(add("Me", (0, 0)));
    let mut app = App::open(&memory, cx);
    app.click("whiteboards-row");
    app.click("whiteboard-plan");
    let whole = f32::from(app.width("wb-item-b1"));
    app.click("wb-zoom-in");
    assert!((f32::from(app.width("wb-item-b1")) - whole * 1.25).abs() < 1.);
    app.click("wb-zoom-reset");
    app.click("wb-zoom-out");
    assert!((f32::from(app.width("wb-item-b1")) - whole * 0.8).abs() < 1.);
    app.click("wb-canvas");
    app.keys("secondary-0");
    assert!((f32::from(app.width("wb-item-b1")) - whole).abs() < 1.);
    app.close();
}

#[gpui_kit::test]
fn a_whiteboard_is_found_by_its_name(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    app.keys(morgan_ui::actions::FIND_KEYS);
    app.input("pla");
    assert!(app.shows("hit-whiteboard-plan"));
    app.keys("enter");
    assert!(app.shows("wb-canvas"), "the whiteboard is open");
    app.close();
}

#[gpui_kit::test]
fn a_refused_text_leaves_the_focus_where_it_is(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    memory.3.store(true, Ordering::Relaxed);
    app.keys(morgan_ui::actions::FIND_KEYS);
    app.input("pla");
    memory.3.store(false, Ordering::Relaxed);
    app.wait();
    assert!(app.shows("hit-whiteboard-plan"), "the search was typed in");
    app.close();
}

#[gpui_kit::test]
fn a_number_opens_its_issue_before_a_whiteboard_that_has_it(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Arrows detach");
    memory.owner(Write::Whiteboard(WhiteboardWrite::Create {
        name: "Sprint 1".to_owned(),
    }));
    let mut app = App::open(&memory, cx);
    app.keys(morgan_ui::actions::FIND_KEYS);
    app.input("1");
    app.keys("enter");
    assert!(app.shows("add-relation"), "the issue's page is open");
    app.close();
}

#[gpui_kit::test]
fn a_refused_text_waits_on_its_own_whiteboard(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    memory.owner(Write::Whiteboard(WhiteboardWrite::Create {
        name: "Other".to_owned(),
    }));
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    memory.3.store(true, Ordering::Relaxed);
    app.keys("escape");
    app.click("whiteboards-row");
    app.click("whiteboard-other");
    app.wait();
    assert!(!app.shows("wb-draft"));
    app.click("whiteboards-row");
    app.click("whiteboard-plan");
    app.wait();
    assert!(app.shows("wb-draft"), "back where it was typed");
    memory.3.store(false, Ordering::Relaxed);
    app.click("whiteboards-row");
    app.wait();
    assert_eq!(shown(&memory).items[0].text, "Why now?");
    app.close();
}

#[gpui_kit::test]
fn closing_writes_a_refused_text_that_is_in_no_editor(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    memory.3.store(true, Ordering::Relaxed);
    app.keys("escape");
    app.click("whiteboards-row");
    app.wait();
    assert!(!app.cx.simulate_close(), "it cannot be written yet");
    memory.3.store(false, Ordering::Relaxed);
    assert!(app.cx.simulate_close());
    assert_eq!(shown(&memory).items[0].text, "Why now?");
    app.close();
}

#[gpui_kit::test]
fn quitting_writes_what_is_being_typed(cx: &mut TestAppContext) {
    let memory = tracker();
    create(&memory);
    let mut app = App::open(&memory, cx);
    typing_a_note(&mut app);
    app.cx.cx.update(gpui_kit::App::shutdown);
    assert_eq!(shown(&memory).items[0].text, "Why now?");
}
