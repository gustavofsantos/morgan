mod support;

use morgan_core::{Core, CoreError};
use morgan_protocol::{Address, Item, Layout, Task, TaskInit};
use support::{claude, core, gemini, holding, me};

fn task(core: &mut Core) -> (String, Task) {
    let board = core
        .create_board(&me(), "Summer sale launch", Layout::Taskboard)
        .unwrap()
        .value
        .id;
    let init = TaskInit {
        title: "Checkout".into(),
        ..Default::default()
    };
    let task = core.create_task(&me(), &board, init).unwrap().value;
    (board, task)
}

fn comments(core: &mut Core, task: &str) -> Vec<String> {
    match core.read(&me(), &Address::task(task)).unwrap() {
        Item::Task(task) => task.comments.into_iter().map(|c| c.body).collect(),
        other => panic!("not a task: {other:?}"),
    }
}

#[test]
fn the_person_and_agents_comment_oldest_first_and_board_content_carries_them() {
    let (mut core, _events) = core();
    let (board, task) = task(&mut core);
    core.add_comment(&me(), &task.id, "  First look  ").unwrap();
    let agent = holding(&mut core, &claude(), &board);
    let theirs = core
        .add_comment(&agent, &task.id, "Found the **bug**")
        .unwrap();
    assert_eq!(theirs.value.address, Address::comment(&theirs.value.id));
    assert_eq!(
        comments(&mut core, &task.id),
        ["First look", "Found the **bug**"]
    );
    let content = core.open_board(&me(), &board).unwrap();
    assert_eq!(content.tasks[0].comments.len(), 2);
    match core.read(&me(), &theirs.value.address).unwrap() {
        Item::Comment(comment) => assert_eq!(comment.task_id, task.id),
        other => panic!("not a comment: {other:?}"),
    }
    let empty = core.add_comment(&me(), &task.id, "   ").unwrap_err();
    assert!(matches!(empty, CoreError::Invalid(_)), "{empty:?}");
    // The comment never enters the task's record: changing the task keeps them apart.
    core.archive(&me(), &task.address).unwrap();
    let gone = core.add_comment(&me(), &task.id, "late").unwrap_err();
    assert!(matches!(gone, CoreError::NotFound(_)), "{gone:?}");
}

#[test]
fn only_the_author_edits_and_an_agent_removes_only_its_own() {
    let (mut core, _events) = core();
    let (board, task) = task(&mut core);
    let mine = core.add_comment(&me(), &task.id, "Mine").unwrap().value;
    let agent = holding(&mut core, &claude(), &board);
    let theirs = core
        .add_comment(&agent, &task.id, "Claude's")
        .unwrap()
        .value;

    let edited = core
        .update_comment(&agent, &theirs.id, "Claude's, fixed")
        .unwrap();
    assert!(edited.value.edited_at.is_some());
    let not_mine = core.update_comment(&me(), &theirs.id, "x").unwrap_err();
    assert!(matches!(not_mine, CoreError::NotAuthor(_)), "{not_mine:?}");
    let refused = core.remove_comment(&agent, &mine.id).unwrap_err();
    assert!(matches!(refused, CoreError::NotAuthor(_)), "{refused:?}");
    let archive = core.archive(&agent, &theirs.address).unwrap_err();
    assert!(matches!(archive, CoreError::Invalid(_)), "{archive:?}");

    let other = holding(&mut core, &gemini(), &board);
    let foreign = core.remove_comment(&other, &theirs.id).unwrap_err();
    assert!(matches!(foreign, CoreError::NotAuthor(_)), "{foreign:?}");

    let removed = core.remove_comment(&me(), &theirs.id).unwrap();
    assert_eq!(comments(&mut core, &task.id), ["Mine"]);
    core.undo(&me(), &removed.change.id).unwrap();
    assert_eq!(comments(&mut core, &task.id), ["Mine", "Claude's, fixed"]);
}
