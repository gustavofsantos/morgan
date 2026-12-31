use morgan_issues_model::{ItemColor, ItemKind, Scope};

#[test]
fn a_colour_is_read_by_its_word_and_an_unknown_one_lists_them() {
    for color in ItemColor::ALL {
        assert_eq!(color.word().parse(), Ok(color));
    }
    let refused = "red".parse::<ItemColor>().unwrap_err();
    assert!(refused.contains("white, yellow"), "{refused}");
}

#[test]
fn kinds_and_addresses_read_as_mi_writes_them() {
    let words = [ItemKind::Box, ItemKind::Note, ItemKind::Text].map(ItemKind::word);
    assert_eq!(words, ["box", "note", "text"]);
    let scope = Scope::Whiteboard("plan".to_owned());
    assert_eq!(scope.to_string(), "mi://whiteboard/plan");
    let board = Scope::Board("tasks".to_owned());
    assert_eq!(board.to_string(), "mi://board/tasks");
}
