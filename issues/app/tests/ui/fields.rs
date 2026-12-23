//! What is changed where it is read: a type's names, a column's place.

use gpui_kit::TestAppContext;
use morgan_issues_model::{Read, Reply};

use crate::support::{App, Memory, tracker};

fn type_names(memory: &Memory) -> Vec<(String, String)> {
    let reply = memory.read(Read::RelationTypes);
    let Reply::RelationTypes(kinds) = reply else {
        panic!("{reply:?}")
    };
    kinds.into_iter().map(|k| (k.name, k.inverse)).collect()
}

#[gpui_kit::test]
fn a_type_is_renamed_in_its_own_fields(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Any");
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("add-relation");
    app.click("edit-types");
    let before = type_names(&memory);
    app.click("type-inverse-depends-on");
    app.input(" too");
    app.keys("enter");
    let after = type_names(&memory);
    assert_eq!(after.len(), before.len());
    assert!(after.iter().any(|(_, inverse)| inverse.ends_with(" too")));
}

#[gpui_kit::test]
fn a_column_is_dragged_to_another_place(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    app.more(3);
    app.drag("place-doing", "place-todo");
    let board = memory.board("tasks");
    let ids: Vec<_> = board.columns.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["backlog", "doing", "todo", "needs-me", "done"]);
}
