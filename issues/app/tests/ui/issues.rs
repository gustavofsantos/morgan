//! Filing an issue, reading it, saying something and moving it.

use gpui_kit::test::TestQueryExt;
use gpui_kit::{TestAppContext, px, size};
use morgan_issues_model::{Actor, Auth, Command, NewComment, Priority, Reply, Target, Write};

use crate::support::{App, tracker};

#[gpui_kit::test]
fn an_issue_is_filed_with_accents_from_the_keyboard(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    app.keys(morgan_ui::actions::NEW_ITEM_KEYS);
    app.input("Ação à noite");
    app.click("create-issue");
    assert_eq!(memory.issue(1).title, "Ação à noite");
    assert!(app.shows("card-MOR-1"));
}

#[gpui_kit::test]
fn what_an_agent_does_shows_up_by_itself(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    assert!(!app.shows("card-MOR-1"));
    memory.file("Filed by someone else");
    app.wait();
    assert!(app.shows("card-MOR-1"));
}

#[gpui_kit::test]
fn a_card_opens_its_issue_where_the_owner_comments(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("edit-description");
    app.input("Because **reasons**.");
    app.click("done-description");
    assert_eq!(memory.issue(1).description, "Because **reasons**.");

    app.click("edit-description");
    app.input(" More.");
    // Leaving the page keeps what was typed.
    app.click("back");
    assert!(memory.issue(1).description.contains("More."));
    assert!(app.shows("card-MOR-1"));
}

#[gpui_kit::test]
fn a_comment_is_written_and_an_issue_is_moved(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("comment");
    app.input("Looks good.");
    app.click("add-subtask");
    app.input("A part of it");
    app.click("create-subtask");
    app.click("cancel-subtask");
    app.click("fold-subtasks");
    app.click("fold-subtasks");
    assert!(
        !app.shows("fold-relations"),
        "with nothing tied there is no section"
    );
    app.click("fold-activity");
    assert!(!app.shows("send-comment"));
    app.click("fold-activity");
    app.click("send-comment");
    app.click("activity-history");
    app.click("activity-all");
    app.click("activity-comments");
    assert_eq!(memory.issue(1).comments[0].author, Actor::Owner);
    assert_eq!(memory.issue(1).comments[0].text, "Looks good.");

    app.click("column");
    app.keys("down down down enter");
    assert_eq!(memory.issue(1).column, "doing");
    app.click("priority");
    app.keys("down down enter");
    assert_eq!(memory.issue(1).priority, Priority::Urgent);
}

#[gpui_kit::test]
fn the_list_shows_the_same_issues_and_folds(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("In the list");
    let mut app = App::open(&memory, cx);
    app.more(2);
    assert!(app.shows("row-MOR-1"));
    app.click("group-backlog");
    assert!(!app.shows("row-MOR-1"));
    app.click("group-backlog");
    app.click("row-MOR-1");
    assert!(app.shows("send-comment"));
}

#[gpui_kit::test]
fn the_owner_writes_an_issue_an_agent_holds(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Held");
    let reply = morgan_issues_app::Backend::send(
        memory.as_ref(),
        Command::RequestToken {
            name: "fixer".into(),
            target: "MOR-1".parse::<Target>().unwrap(),
        },
    )
    .unwrap();
    let Reply::Token(grant) = reply else {
        panic!("{reply:?}")
    };
    let comment = Write::Comment {
        issue: morgan_issues_model::IssueKey(1),
        comment: NewComment {
            body: "Which one?".into(),
            answers: vec!["The first".into(), "The second".into()],
        },
    };
    morgan_issues_app::Backend::send(
        memory.as_ref(),
        Command::Write(Auth::Token(grant.token), comment),
    )
    .unwrap();

    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("send-comment");
    assert_eq!(
        memory.issue(1).comments.len(),
        1,
        "an empty comment is not sent"
    );
    let view = memory.issue(1);
    assert_eq!(view.comments[0].author, Actor::Agent("fixer".into()));
    assert_eq!(view.priority, Priority::None);

    app.click("answer-0-1");
    let said = &memory.issue(1).comments[1];
    assert_eq!(
        (&said.author, said.text.as_str()),
        (&Actor::Owner, "The second")
    );
    assert!(
        !app.shows("answer-0-1"),
        "an answered question offers nothing"
    );
}

#[gpui_kit::test]
fn issues_are_tied_followed_and_untied_with_types_of_ones_own(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("First");
    memory.file("Second");
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-2");

    app.click("add-relation");
    app.input("first");
    app.click("found-MOR-1");
    assert_eq!(memory.issue(2).relations[0].id, "depends-on");

    app.click("open-depends-on-1");
    assert_eq!(memory.issue(1).relations[0].id, "blocks");
    assert!(app.shows("untie-blocks-2"));
    app.click("untie-blocks-2");
    assert_eq!(memory.issue(1).relations.len(), 0);

    app.click("add-relation");
    app.click("edit-types");
    app.click("remove-type-duplicate-of");
    assert!(!app.shows("remove-type-subtask-of"), "it cannot be removed");
    assert!(!app.shows("tie-duplicate-of"));
    app.click("tie-has-subtask");
    app.click("found-MOR-2");
    assert_eq!(memory.issue(2).relations[0].id, "subtask-of");
}

#[gpui_kit::test]
fn many_matches_are_listed_a_few_at_a_time_and_ties_fold(cx: &mut TestAppContext) {
    let memory = tracker();
    for n in 1..=9 {
        memory.file(&format!("Part {n}"));
    }
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("add-relation");
    assert!(!app.shows("found-MOR-8"), "only the first matches");
    app.click("more-matches");
    assert!(app.shows("found-MOR-8"));
    app.click("found-MOR-2");

    app.click("fold-relations");
    assert!(!app.shows("add-relation"));
    app.click("fold-relations");
    assert!(app.shows("add-relation"));
}

#[gpui_kit::test]
fn the_board_is_filtered_and_issues_are_found(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Arrows detach");
    memory.file("Weekly summary");
    let mut app = App::open(&memory, cx);

    app.click("filter");
    app.click("only-column-1");
    app.keys("escape");
    assert!(!app.shows("card-MOR-1"), "only Doing is shown");
    app.click("clear-filter");
    assert!(app.shows("card-MOR-1"));

    app.keys(morgan_ui::actions::FIND_KEYS);
    app.input("weekly");
    assert!(app.shows("hit-MOR-2"));
    assert!(!app.shows("hit-MOR-1"));
    app.keys("enter");
    assert!(app.shows("add-relation"), "the issue's page is open");
}

#[gpui_kit::test]
fn a_folded_column_keeps_its_width_and_opens_on_a_click(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Waiting around");
    let mut app = App::open(&memory, cx);

    let width = app.width("column-backlog");
    app.click("fold-column-backlog");
    assert!(!app.shows("card-MOR-1"));
    // Columns never differ in size, folded or not.
    assert_eq!(app.width("open-column-backlog"), width);
    assert_eq!(app.width("open-column-done"), width);
    app.click("open-column-backlog");
    assert!(app.shows("card-MOR-1"));
}

#[gpui_kit::test]
fn a_folded_last_column_stays_inside_a_narrow_window(cx: &mut TestAppContext) {
    let memory = tracker();
    // An empty board has no columns to show.
    memory.file("Anything");
    let mut app = App::open(&memory, cx);
    app.cx.simulate_resize(size(px(900.), px(700.)));
    app.settle();

    let strip = app
        .cx
        .update(|window, _| window.find_by_label("Expand Done").bounds());
    assert!(strip.right() <= px(900.), "cut off at {:?}", strip.right());
}

#[gpui_kit::test]
fn a_board_with_no_issues_shows_the_sea_and_offers_the_first_one(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    assert!(
        !app.shows("column-backlog"),
        "the sea stands for the columns"
    );
    app.click("sea");
    app.wait();
    assert!(app.shows("sea"));

    app.click("add-issue");
    app.input("The first one");
    app.click("create-issue");
    assert!(app.shows("card-MOR-1"));
    assert!(!app.shows("sea"));
    let dashed = app
        .cx
        .update(|window, _| window.try_find_by_label("New issue").is_some());
    assert!(dashed);
}

#[gpui_kit::test]
fn enter_creates_what_was_typed_and_in_a_long_field_breaks_the_line(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    app.keys(morgan_ui::actions::NEW_ITEM_KEYS);
    app.input("Doors");
    app.keys("tab");
    app.input("one");
    app.keys("enter");
    app.input("two");
    assert!(
        app.shows("create-issue"),
        "the dialog stays in a long field"
    );
    app.click("create-issue");
    assert_eq!(memory.issue(1).description, "one\ntwo");

    app.click("new-board");
    app.input("Ideas");
    app.keys("enter");
    app.wait();
    assert_eq!(memory.board("ideas").name, "Ideas");
    app.close();
}
