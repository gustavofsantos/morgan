//! Documents written, tied to issues and projects.

use gpui_kit::TestAppContext;
use morgan_issues_model::{
    DocumentId, DocumentView, DocumentWrite, ProjectColor, Read, Reply, Write,
};

use crate::support::{App, Memory, tracker};

fn document(backend: &Memory, number: u32) -> DocumentView {
    let reply = backend.read(Read::Document(DocumentId(number)));
    let Reply::Document(view) = reply else {
        panic!("no document: {reply:?}")
    };
    *view
}

fn plan(backend: &Memory, body: &str) {
    let reply = backend.owner_reply(Write::Document(DocumentWrite::Create {
        title: "Plan".to_owned(),
        body: body.to_owned(),
        projects: Vec::new(),
    }));
    assert_eq!(reply, Reply::Done("DOC-1".to_owned()));
}

#[gpui_kit::test]
fn a_new_document_opens_to_be_written_and_keeps_what_was_typed(cx: &mut TestAppContext) {
    let backend = tracker();
    backend.file("Keep old links working");
    let mut app = App::open(&backend, cx);
    app.click("documents");
    app.click("new-document");
    app.click("manuscript");
    app.input("First @links");
    assert!(app.shows("mention-1"));
    app.keys("enter");
    app.wait();
    assert_eq!(document(&backend, 1).document.body, "First MOR-1");

    assert!(app.shows("named-1"));
    app.click("documents");
    assert!(app.shows("document-1"));
    assert_eq!(backend.issue(1).documents.len(), 1);
}

#[gpui_kit::test]
fn a_selected_passage_is_filed_as_an_issue_the_text_names(cx: &mut TestAppContext) {
    let backend = tracker();
    plan(&backend, "- Search documents");
    let mut app = App::open(&backend, cx);
    app.click("documents");
    app.click("document-1");
    app.click("manuscript");
    app.keys("secondary-a");
    app.click("issue-from-selection");
    app.wait();
    assert_eq!(backend.issue(1).title, "Search documents");
    assert_eq!(
        document(&backend, 1).document.body,
        "- Search documents MOR-1"
    );
    // Leaving the page does not put the old text back.
    app.click("documents");
    assert_eq!(
        document(&backend, 1).document.body,
        "- Search documents MOR-1"
    );
}

#[gpui_kit::test]
fn a_document_takes_projects_and_is_deleted_after_asking(cx: &mut TestAppContext) {
    let backend = tracker();
    backend.owner(Write::CreateProject {
        name: "Web".to_owned(),
        color: ProjectColor::Blue,
    });
    plan(&backend, "Text");
    let mut app = App::open(&backend, cx);
    app.click("documents");
    app.click("document-1");
    app.click("document-projects");
    app.keys("down enter");
    assert_eq!(document(&backend, 1).document.projects, ["web"]);

    app.more(2);
    app.confirm("delete-document");
    let reply = backend.read(Read::Documents(None));
    assert_eq!(reply, Reply::Documents(Vec::new()));
}

const AGENT_TEXT: &str = "* one\n* two\n\n```mermaid\nflowchart LR; A-->B\n```\n";

#[gpui_kit::test]
fn opening_a_document_does_not_rewrite_it_and_formatting_is_typed_in_place(
    cx: &mut TestAppContext,
) {
    let backend = tracker();
    plan(&backend, AGENT_TEXT);
    let stored = document(&backend, 1).document.body;
    let mut app = App::open(&backend, cx);
    app.click("documents");
    app.click("document-1");
    app.click("documents");
    assert_eq!(document(&backend, 1).document.body, stored);
    // Its diagram is drawn, and an edit of the prose keeps the diagram's code as written.
    app.click("document-1");
    assert!(app.shows("diagram"));
    app.click("manuscript");
    app.input("!");
    app.click("documents");
    let edited = document(&backend, 1).document.body;
    assert!(
        edited.ends_with("```mermaid\nflowchart LR; A-->B\n```\n\n!"),
        "{edited}"
    );

    app.click("new-document");
    app.click("manuscript");
    app.input("# Goals");
    app.keys("enter");
    app.input("- ship it");
    app.click("documents");
    assert_eq!(document(&backend, 2).document.body, "# Goals\n\n- ship it");
}

#[gpui_kit::test]
fn a_diagram_shows_its_code_to_be_changed_and_a_wrong_one_says_why(cx: &mut TestAppContext) {
    let backend = tracker();
    plan(&backend, "```mermaid\nflowchart LR; A-->B\n```");
    let mut app = App::open(&backend, cx);
    app.click("documents");
    app.click("document-1");
    app.click("edit-diagram");
    assert!(app.shows("diagram-code"));
    app.keys("secondary-a");
    app.input("nonsense");
    assert!(app.shows("diagram-error"));
    app.click("documents");
    let body = document(&backend, 1).document.body;
    assert_eq!(body, "```mermaid\nnonsense\n```");
}

#[gpui_kit::test]
fn a_diagram_typed_in_the_text_is_drawn_once_the_typing_leaves_it(cx: &mut TestAppContext) {
    let backend = tracker();
    let mut app = App::open(&backend, cx);
    app.click("documents");
    app.click("new-document");
    app.click("manuscript");
    app.input("```mermaid");
    app.keys("enter");
    app.input("flowchart LR; A-->B");
    // A click past the block.
    app.click("manuscript");
    assert!(app.shows("diagram"));
    app.click("documents");
    let body = document(&backend, 1).document.body;
    assert_eq!(body, "```mermaid\nflowchart LR; A-->B\n```");
}
