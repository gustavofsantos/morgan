mod support;

use morgan_core::{Core, CoreError};
use morgan_protocol::{Command, Layout, StatusCategory, TaskInit};
use support::{claude, core, holding, me};

fn taskboard(core: &mut Core) -> String {
    core.create_board(&me(), "Summer sale launch", Layout::Taskboard)
        .unwrap()
        .value
        .id
}

fn ids(core: &mut Core, board: &str) -> Vec<String> {
    core.open_board(&me(), board)
        .unwrap()
        .board
        .statuses
        .into_iter()
        .map(|status| status.id)
        .collect()
}

#[test]
fn a_status_goes_into_its_category_and_moves_only_there() {
    let (mut core, _) = core();
    let board = taskboard(&mut core);
    core.add_status(
        &me(),
        &board,
        morgan_core::NewStatus {
            name: "In Review",
            category: StatusCategory::Started,
            index: None,
        },
    )
    .unwrap();
    core.add_status(
        &me(),
        &board,
        morgan_core::NewStatus {
            name: "Ideas",
            category: StatusCategory::Backlog,
            index: Some(0),
        },
    )
    .unwrap();
    core.add_status(
        &me(),
        &board,
        morgan_core::NewStatus {
            name: "  ",
            category: StatusCategory::Started,
            index: None,
        },
    )
    .unwrap_err();
    let again = core
        .add_status(
            &me(),
            &board,
            morgan_core::NewStatus {
                name: "In Review",
                category: StatusCategory::Started,
                index: None,
            },
        )
        .unwrap();
    assert!(again.value.statuses.iter().any(|s| s.id == "in-review-2"));
    assert_eq!(
        ids(&mut core, &board),
        [
            "ideas",
            "backlog",
            "todo",
            "in-progress",
            "in-review",
            "in-review-2",
            "done",
            "canceled"
        ]
    );
    core.move_status(&me(), &board, "in-review", 0).unwrap();
    core.move_status(&me(), &board, "ideas", 9).unwrap();
    assert_eq!(
        &ids(&mut core, &board)[..5],
        ["backlog", "ideas", "todo", "in-review", "in-progress"]
    );
    let canceled = core.add_status(
        &me(),
        &board,
        morgan_core::NewStatus {
            name: "Dropped",
            category: StatusCategory::Canceled,
            index: None,
        },
    );
    assert!(matches!(canceled, Err(CoreError::Invalid(_))));
    let renamed = core
        .rename_status(&me(), &board, "in-progress", "Doing")
        .unwrap();
    assert!(renamed.value.statuses.iter().any(|s| s.name == "Doing"));
    assert!(core.rename_status(&me(), &board, "nope", "x").is_err());
}

#[test]
fn removing_a_status_moves_its_tasks_and_keeps_one_per_category() {
    let (mut core, _) = core();
    let board = taskboard(&mut core);
    core.add_status(
        &me(),
        &board,
        morgan_core::NewStatus {
            name: "In Review",
            category: StatusCategory::Started,
            index: None,
        },
    )
    .unwrap();
    for title in ["One", "Two"] {
        core.create_task(
            &me(),
            &board,
            TaskInit {
                title: title.into(),
                status: Some("in-review".into()),
                ..Default::default()
            },
        )
        .unwrap();
    }
    let only = core.remove_status(&me(), &board, "todo", None);
    assert!(matches!(only, Err(CoreError::Invalid(message)) if message.contains("only status")));
    let itself = core.remove_status(&me(), &board, "in-review", Some("in-review"));
    assert!(itself.is_err());
    let removed = core
        .remove_status(&me(), &board, "in-review", Some("in-progress"))
        .unwrap();
    assert!(!removed.value.statuses.iter().any(|s| s.id == "in-review"));
    let tasks = core.open_board(&me(), &board).unwrap().tasks;
    let titles: Vec<&str> = tasks
        .iter()
        .filter(|t| t.status == "in-progress")
        .map(|t| t.title.as_str())
        .collect();
    assert_eq!(
        titles,
        ["Two", "One"],
        "they keep their order at the bottom"
    );
    core.undo(&me(), &removed.change.id).unwrap();
    assert!(ids(&mut core, &board).contains(&"in-review".to_owned()));
}

#[test]
fn statuses_live_only_on_taskboards_and_agents_need_the_board() {
    let (mut core, _) = core();
    let wall = core
        .create_board(&me(), "Ideias", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let on_wall = core.add_status(
        &me(),
        &wall,
        morgan_core::NewStatus {
            name: "Doing",
            category: StatusCategory::Started,
            index: None,
        },
    );
    assert!(matches!(on_wall, Err(CoreError::Invalid(_))));
    let board = taskboard(&mut core);
    let as_claude = holding(&mut core, &claude(), &board);
    core.execute(
        &as_claude,
        Command::AddStatus {
            board: board.clone(),
            name: "Blocked".into(),
            category: StatusCategory::Started,
            index: None,
        },
    )
    .unwrap();
    core.execute(
        &me(),
        Command::RenameStatus {
            board: board.clone(),
            status: "blocked".into(),
            name: "Waiting".into(),
        },
    )
    .unwrap();
    core.execute(
        &me(),
        Command::MoveStatus {
            board: board.clone(),
            status: "blocked".into(),
            index: 0,
        },
    )
    .unwrap();
    let removed = core
        .execute(
            &me(),
            Command::RemoveStatus {
                board: board.clone(),
                status: "blocked".into(),
                to: None,
            },
        )
        .unwrap();
    assert_eq!(removed["value"]["statuses"].as_array().unwrap().len(), 5);
}
