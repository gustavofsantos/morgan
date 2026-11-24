use crate::board::{Content, NodeKind};
use crate::todo::FieldEdit;

fn list() -> Content {
    Content::create(NodeKind::Todo, "Launch").unwrap()
}

fn texts(content: &Content) -> Vec<String> {
    content.todo_items().into_iter().map(|i| i.text).collect()
}

fn fork(content: &mut Content) -> Content {
    let id = content.id().to_owned();
    let bytes = content.tracked_mut().save_full();
    Content::from_snapshot(&id, &bytes).unwrap()
}

#[test]
fn a_new_list_has_a_title_and_no_items() {
    let content = list();
    assert_eq!(content.title(), "Launch");
    assert!(content.todo_items().is_empty());
    assert_eq!(content.todo_progress(), (0, 0));
}

#[test]
fn items_are_added_after_a_given_item_and_read_in_order() {
    let mut content = list();
    let a = content.add_todo_item(None, "one").unwrap();
    let c = content.add_todo_item(Some(&a), "three").unwrap();
    content.add_todo_item(Some(&a), "two").unwrap();
    assert_eq!(texts(&content), ["one", "two", "three"]);
    content.move_todo_item(&c, None).unwrap();
    assert_eq!(texts(&content), ["three", "one", "two"]);
    assert!(content.move_todo_item(&c, Some(&c)).is_err());
}

#[test]
fn ticking_stamps_checked_at_and_unticking_clears_it() {
    let mut content = list();
    let id = content.add_todo_item(None, "pack").unwrap();
    content.set_todo_checked(&id, true).unwrap();
    let item = &content.todo_items()[0];
    assert!(item.checked && item.checked_at.is_some());
    assert_eq!(content.todo_progress(), (1, 1));
    content.set_todo_checked(&id, false).unwrap();
    let item = &content.todo_items()[0];
    assert!(!item.checked && item.checked_at.is_none());
}

#[test]
fn removing_an_item_archives_it_and_a_removed_item_cannot_be_edited() {
    let mut content = list();
    let id = content.add_todo_item(None, "gone").unwrap();
    content.archive_todo_item(&id).unwrap();
    assert!(content.todo_items().is_empty());
    assert!(content.set_todo_checked(&id, true).is_err());
    assert!(content.set_todo_text(&id, "x").is_err());
}

#[test]
fn text_edits_touch_only_the_changed_characters() {
    let mut content = list();
    let id = content.add_todo_item(None, "ship the box").unwrap();
    content.set_todo_text(&id, "ship the big box").unwrap();
    assert_eq!(texts(&content), ["ship the big box"]);
    content.replace_todo_text(&id, (0, 4), "send").unwrap();
    assert_eq!(texts(&content), ["send the big box"]);
    assert!(content.replace_todo_text(&id, (5, 99), "").is_err());
}

#[test]
fn concurrent_edits_to_one_item_and_a_move_merge() {
    let mut a = list();
    let first = a.add_todo_item(None, "one").unwrap();
    let second = a.add_todo_item(Some(&first), "two").unwrap();
    let mut b = fork(&mut a);
    a.replace_todo_text(&first, (3, 3), "!").unwrap();
    b.move_todo_item(&first, Some(&second)).unwrap();
    b.set_todo_checked(&second, true).unwrap();
    a.tracked_mut().merge_from(b.tracked_mut()).unwrap();
    assert_eq!(texts(&a), ["two", "one!"]);
    assert!(a.todo_items()[0].checked);
}

#[test]
fn due_and_assignee_are_set_kept_and_cleared() {
    let mut content = list();
    let id = content.add_todo_item(None, "call").unwrap();
    let set = |s: &str| FieldEdit::Set(s.to_owned());
    content
        .set_todo_fields(&id, &set("2026-12-01"), &set("Ana"))
        .unwrap();
    let item = &content.todo_items()[0];
    assert_eq!(item.due.as_deref(), Some("2026-12-01"));
    assert_eq!(item.assignee.as_deref(), Some("Ana"));
    content
        .set_todo_fields(&id, &FieldEdit::Clear, &FieldEdit::Keep)
        .unwrap();
    let item = &content.todo_items()[0];
    assert_eq!(
        (item.due.clone(), item.assignee.as_deref()),
        (None, Some("Ana"))
    );
}

#[test]
fn only_a_todo_list_has_items() {
    let mut doc = Content::create(NodeKind::Doc, "Doc").unwrap();
    assert!(doc.add_todo_item(None, "x").is_err());
    assert!(doc.todo_items().is_empty());
}

#[test]
fn a_duplicate_has_its_own_items_with_their_state() {
    let mut content = list();
    let a = content.add_todo_item(None, "one").unwrap();
    content.add_todo_item(Some(&a), "two").unwrap();
    content.set_todo_checked(&a, true).unwrap();
    let copy = content.duplicate_owned(NodeKind::Todo).unwrap();
    assert_ne!(copy.id(), content.id());
    assert_eq!(copy.title(), "Launch");
    assert_eq!(texts(&copy), ["one", "two"]);
    assert_eq!(copy.todo_progress(), (1, 2));
    assert_ne!(copy.todo_items()[0].id, a);
}
