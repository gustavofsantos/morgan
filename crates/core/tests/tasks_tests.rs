mod support;

use morgan_core::{Core, CoreError};
use morgan_protocol::{
    Address, Agent, AgentInit, Assignee, Command, Item, Layout, Priority, RunState, Task, TaskInit,
    TaskPatch,
};
use support::{claude, core, gemini, holding, me};

fn board(core: &mut Core, layout: Layout) -> String {
    core.create_board(&me(), "Summer sale launch", layout)
        .unwrap()
        .value
        .id
}

fn task(core: &mut Core, board: &str, title: &str, status: Option<&str>) -> Task {
    core.create_task(
        &me(),
        board,
        TaskInit {
            title: title.into(),
            status: status.map(str::to_owned),
            ..Default::default()
        },
    )
    .unwrap()
    .value
}

fn agent(core: &mut Core, name: &str, mailbox: &str) -> Agent {
    core.create_agent(
        &me(),
        AgentInit {
            name: name.into(),
            mailbox: mailbox.into(),
            ..Default::default()
        },
    )
    .unwrap()
    .value
}

/// The titles of a status's tasks, top first.
fn status(core: &mut Core, board: &str, status: &str) -> Vec<String> {
    core.open_board(&me(), board)
        .unwrap()
        .tasks
        .into_iter()
        .filter(|task| task.status == status)
        .map(|task| task.title)
        .collect()
}

fn reread(core: &mut Core, id: &str) -> Task {
    match core.read(&me(), &Address::task(id)).unwrap() {
        Item::Task(task) => task,
        other => panic!("not a task: {other:?}"),
    }
}

#[test]
fn new_tasks_get_a_key_and_go_to_the_top_of_their_status() {
    let (mut core, events) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let first = task(&mut core, &tasks, "August newsletter", None);
    task(&mut core, &tasks, "Gift page", None);
    task(&mut core, &tasks, "Size guide", Some("todo"));
    assert_eq!(first.key, "SUM-1");
    assert_eq!(first.address, format!("morgan://task/{}", first.id));
    assert_eq!(first.status, "backlog");
    assert_eq!(first.priority, Priority::None);
    assert_eq!(
        status(&mut core, &tasks, "backlog"),
        ["Gift page", "August newsletter"]
    );
    assert_eq!(status(&mut core, &tasks, "todo"), ["Size guide"]);
    let event = events.take().pop().unwrap();
    assert_eq!(event.boards, std::slice::from_ref(&tasks));
    assert_eq!(event.tasks.len(), 1);
    let unknown = core.create_task(
        &me(),
        &tasks,
        TaskInit {
            title: "x".into(),
            status: Some("nope".into()),
            ..Default::default()
        },
    );
    assert!(matches!(unknown, Err(CoreError::Invalid(_))));
    let empty = core.create_task(&me(), &tasks, TaskInit::default());
    assert!(matches!(empty, Err(CoreError::Invalid(_))));
}

#[test]
fn numbers_are_never_given_twice_and_the_prefix_can_change() {
    let (mut core, _) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let one = task(&mut core, &tasks, "One", None);
    core.archive(&me(), &one.address).unwrap();
    let two = task(&mut core, &tasks, "Two", None);
    assert_eq!(two.key, "SUM-2");
    core.set_prefix(&me(), &tasks, " ssl ").unwrap();
    assert_eq!(reread(&mut core, &two.id).key, "SSL-2");
    assert!(core.set_prefix(&me(), &tasks, "TOOLONG").is_err());
    assert!(core.set_prefix(&me(), &tasks, "S-1").is_err());
    let content = core.open_board(&me(), &tasks).unwrap();
    assert_eq!(content.tasks.len(), 1, "an archived task leaves the board");
}

#[test]
fn a_whiteboard_has_notes_and_a_taskboard_has_tasks() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let tasks = board(&mut core, Layout::Taskboard);
    let on_wall = core.create_task(
        &me(),
        &wall,
        TaskInit {
            title: "x".into(),
            ..Default::default()
        },
    );
    assert!(matches!(on_wall, Err(CoreError::Invalid(_))));
    let note_on_tasks = core.create_note(&me(), &tasks, Default::default());
    assert!(matches!(note_on_tasks, Err(CoreError::Invalid(_))));
}

#[test]
fn moving_a_task_dates_its_status_and_closes_it_in_done() {
    let mut core = core().0.with_clock(tick);
    let tasks = board(&mut core, Layout::Taskboard);
    let t = task(&mut core, &tasks, "Price list", None);
    let other = task(&mut core, &tasks, "Banner", Some("in-progress"));
    let moved = core
        .move_task(&me(), &t.id, "in-progress", Some(1))
        .unwrap();
    assert!(moved.value.status_at > t.status_at);
    assert_eq!(
        status(&mut core, &tasks, "in-progress"),
        ["Banner", "Price list"]
    );
    let same = core
        .move_task(&me(), &t.id, "in-progress", Some(0))
        .unwrap();
    assert_eq!(
        same.value.status_at, moved.value.status_at,
        "same status keeps its date"
    );
    let done = core.move_task(&me(), &t.id, "done", None).unwrap().value;
    assert!(done.closed_at.is_some());
    assert_eq!(done.run, None);
    let reopened = core.move_task(&me(), &t.id, "todo", None).unwrap().value;
    assert_eq!(reopened.closed_at, None);
    assert!(core.move_task(&me(), &other.id, "nope", None).is_err());
    core.undo(&me(), &same.change.id).unwrap();
}

#[test]
fn changing_a_task_keeps_what_is_not_given() {
    let (mut core, _) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let t = task(&mut core, &tasks, "Discount codes", None);
    let patched = core
        .update_task(
            &me(),
            &t.id,
            TaskPatch {
                description: Some("Field under the order summary\n".into()),
                priority: Some(Priority::High),
                assignee: Some(Some(Assignee::Person)),
                ..Default::default()
            },
        )
        .unwrap();
    let new = patched.value;
    assert_eq!(new.title, "Discount codes");
    assert_eq!(new.description, "Field under the order summary");
    assert_eq!(new.priority, Priority::High);
    assert_eq!(new.assignee, Some(Assignee::Person));
    assert_eq!(new.thread_id, None, "only an agent gets a thread");
    core.undo(&me(), &patched.change.id).unwrap();
    let back = reread(&mut core, &t.id);
    assert_eq!((back.priority, back.assignee), (Priority::None, None));
    let empty = core.update_task(
        &me(),
        &t.id,
        TaskPatch {
            title: Some("  ".into()),
            ..Default::default()
        },
    );
    assert!(matches!(empty, Err(CoreError::Invalid(_))));
    let nobody = core.update_task(
        &me(),
        &t.id,
        TaskPatch {
            assignee: Some(Some(Assignee::Agent { id: "nope".into() })),
            ..Default::default()
        },
    );
    assert!(nobody.is_err());
}

#[test]
fn giving_a_task_to_an_agent_sends_it_to_its_mailbox() {
    let (mut core, events) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let a = agent(&mut core, "Billing", "billing-api");
    let t = task(&mut core, &tasks, "Discount codes", None);
    let given = core
        .update_task(
            &me(),
            &t.id,
            TaskPatch {
                assignee: Some(Some(Assignee::Agent { id: a.id.clone() })),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    let thread = given.thread_id.clone().unwrap();
    assert_eq!(events.wakes(), [(a.id.clone(), thread.clone())]);
    assert_eq!(given.run, Some(RunState::Queued));
    let content = core.open_thread(&me(), &thread).unwrap();
    assert_eq!(content.thread.subject, "SUM-1 Discount codes");
    assert!(content.messages[0].body.contains(&given.address));

    let run = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    assert_eq!(reread(&mut core, &t.id).run, Some(RunState::Working));
    let reply = morgan_core::parse_reply(
        &Default::default(),
        None,
        r#"{"result":"Two codes are missing"}"#,
        "",
    );
    core.finish_run(&me(), &run, reply).unwrap();
    assert_eq!(reread(&mut core, &t.id).run, Some(RunState::NeedsYou));

    // The same agent again sends nothing; the person's answer in the thread queues the agent.
    core.update_task(
        &me(),
        &t.id,
        TaskPatch {
            priority: Some(Priority::Urgent),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(events.wakes().is_empty());
    core.post_message(
        &me(),
        morgan_core::Post {
            agent: a.id.clone(),
            thread: Some(thread.clone()),
            subject: None,
            body: "Leave them out".into(),
            ..morgan_core::Post::default()
        },
    )
    .unwrap();
    assert_eq!(reread(&mut core, &t.id).run, Some(RunState::Queued));

    // A failed run shows until the next one reads the thread again.
    let run = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    let failed = morgan_core::parse_reply(
        &Default::default(),
        Some("exit code 1"),
        "",
        "not logged in",
    );
    core.finish_run(&me(), &run, failed).unwrap();
    assert_eq!(reread(&mut core, &t.id).run, Some(RunState::Failed));

    // In the last started status, an answer reads as ready for review; closed, it reads as nothing.
    let review = morgan_core::NewStatus {
        name: "In Review",
        category: morgan_protocol::StatusCategory::Started,
        index: None,
    };
    core.add_status(&me(), &tasks, review).unwrap();
    core.move_task(&me(), &t.id, "in-review", None).unwrap();
    let run = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    let worked = morgan_core::parse_reply(
        &Default::default(),
        None,
        r#"{"result":"Done, please check"}"#,
        "",
    );
    core.finish_run(&me(), &run, worked).unwrap();
    assert_eq!(reread(&mut core, &t.id).run, Some(RunState::Review));
    core.move_task(&me(), &t.id, "done", None).unwrap();
    assert_eq!(reread(&mut core, &t.id).run, None);
}

#[test]
fn a_task_given_to_another_agent_goes_to_a_new_thread() {
    let (mut core, events) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let a = agent(&mut core, "Billing", "billing-api");
    let b = agent(&mut core, "Triage", "dlq-triage");
    let t = core
        .create_task(
            &me(),
            &tasks,
            TaskInit {
                title: "Retry refunds".into(),
                assignee: Some(Assignee::Agent { id: a.id.clone() }),
                priority: Some(Priority::Urgent),
                description: Some("From Friday".into()),
                status: None,
            },
        )
        .unwrap()
        .value;
    let first = t.thread_id.clone().unwrap();
    assert_eq!(events.wakes().len(), 1);
    let moved = core
        .update_task(
            &me(),
            &t.id,
            TaskPatch {
                assignee: Some(Some(Assignee::Agent { id: b.id.clone() })),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    let second = moved.thread_id.clone().unwrap();
    assert_ne!(first, second);
    assert_eq!(events.wakes(), [(b.id.clone(), second)]);
    let back = core
        .update_task(
            &me(),
            &t.id,
            TaskPatch {
                assignee: Some(None),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    assert_eq!(back.run, None);
    assert!(events.wakes().is_empty());
}

#[test]
fn an_agent_writes_tasks_with_a_token_and_holds_them() {
    let (mut core, _) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let t = task(&mut core, &tasks, "Banner", None);
    let without = core.move_task(&claude(), &t.id, "todo", None);
    assert!(matches!(without, Err(CoreError::Invalid(_))));
    let as_claude = holding(&mut core, &claude(), &tasks);
    core.move_task(&as_claude, &t.id, "todo", None).unwrap();
    let as_gemini = holding(&mut core, &gemini(), &tasks);
    let held = core.update_task(
        &as_gemini,
        &t.id,
        TaskPatch {
            title: Some("Mine".into()),
            ..Default::default()
        },
    );
    assert!(matches!(held, Err(CoreError::Locked(message)) if message.contains("morgan://task/")));
}

#[test]
fn a_task_is_made_from_a_whiteboard_note_and_found_by_search() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let tasks = board(&mut core, Layout::Taskboard);
    let note = core
        .create_note(
            &me(),
            &wall,
            morgan_protocol::NoteInit {
                text: "## Política de devoluções\nPrazo de 30 dias".into(),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    let made = core
        .execute(
            &me(),
            Command::CreateTaskFromNote {
                note: note.id.clone(),
                board: tasks.clone(),
            },
        )
        .unwrap();
    assert_eq!(made["value"]["title"], "Política de devoluções");
    assert_eq!(made["value"]["fromNote"], note.id.as_str());
    let from_tasks = core.task_from_note(&me(), &note.id, &wall);
    assert!(from_tasks.is_err());
    let found = core.search(&me(), "politica", None).unwrap();
    assert_eq!(found.tasks.len(), 1);
    assert_eq!(found.tasks[0].task.key, "SUM-1");
    assert_eq!(found.notes.len(), 1);
    let by_key = core.search(&me(), "sum-1", None).unwrap();
    assert_eq!(by_key.tasks.len(), 1);
}

#[test]
fn the_shell_drives_tasks_with_commands() {
    let (mut core, _) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let created = core
        .execute(
            &me(),
            Command::CreateTask {
                board: tasks.clone(),
                task: TaskInit {
                    title: "Banner".into(),
                    ..Default::default()
                },
            },
        )
        .unwrap();
    let id = created["value"]["id"].as_str().unwrap().to_owned();
    let moved = core
        .execute(
            &me(),
            Command::MoveTask {
                task: id.clone(),
                status: "todo".into(),
                index: None,
            },
        )
        .unwrap();
    assert_eq!(moved["value"]["status"], "todo");
    let updated = core
        .execute(
            &me(),
            Command::UpdateTask {
                task: id,
                patch: TaskPatch {
                    priority: Some(Priority::Low),
                    ..Default::default()
                },
            },
        )
        .unwrap();
    assert_eq!(updated["value"]["priority"], "low");
    let prefix = core
        .execute(
            &me(),
            Command::SetPrefix {
                board: tasks,
                prefix: "ban".into(),
            },
        )
        .unwrap();
    assert_eq!(prefix["value"]["prefix"], "BAN");
}

fn tick() -> i64 {
    use std::sync::atomic::{AtomicI64, Ordering};
    static NOW: AtomicI64 = AtomicI64::new(1_000);
    NOW.fetch_add(1_000, Ordering::SeqCst)
}

#[test]
fn an_agent_that_answers_through_its_mailbox_has_read_the_task() {
    let (mut core, _events) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let a = agent(&mut core, "Billing", "billing-api");
    let t = task(&mut core, &tasks, "Refund rules", None);
    let patch = TaskPatch {
        assignee: Some(Some(Assignee::Agent { id: a.id.clone() })),
        ..Default::default()
    };
    let thread = core
        .update_task(&me(), &t.id, patch)
        .unwrap()
        .value
        .thread_id;
    let answer = morgan_core::Post {
        agent: a.id.clone(),
        thread,
        subject: None,
        body: "Which countries?".into(),
        ..morgan_core::Post::default()
    };
    core.post_message(&morgan_core::Ctx::agent("Billing", "conn-3"), answer)
        .unwrap();
    assert_eq!(reread(&mut core, &t.id).run, Some(RunState::NeedsYou));
}
