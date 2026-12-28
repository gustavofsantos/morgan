//! Documents, and how they tie to projects and issues.

use crate::support::{Tracker, refused};
use morgan_issues_model::{
    Auth, Command, DocumentId, DocumentView, DocumentWrite, ErrorCode, IssueKey, ProjectColor,
    Read, Reply, Write,
};

fn new(title: &str, body: &str, projects: &[&str]) -> Write {
    Write::Document(DocumentWrite::Create {
        title: title.to_owned(),
        body: body.to_owned(),
        projects: projects.iter().map(|id| (*id).to_owned()).collect(),
    })
}

fn read(tracker: &mut Tracker, id: u32) -> DocumentView {
    let reply = tracker.0.run(Command::Read(Read::Document(DocumentId(id))));
    let Reply::Document(view) = reply else {
        panic!("no document: {reply:?}")
    };
    *view
}

#[test]
fn a_document_is_associated_with_projects_and_outlives_them() {
    let mut tracker = Tracker::new();
    for name in ["Web", "Tap"] {
        let project = Write::CreateProject {
            name: name.to_owned(),
            color: ProjectColor::Blue,
        };
        tracker.done(Auth::Owner, project);
    }
    tracker.done(Auth::Owner, new("Plan", "", &["web", "tap", "web"]));
    assert_eq!(read(&mut tracker, 1).document.projects, ["web", "tap"]);
    let reply = tracker.write(Auth::Owner, new("Lost", "", &["nowhere"]));
    assert_eq!(refused(&reply).0, ErrorCode::Invalid);

    tracker.done(Auth::Owner, Write::RemoveProject("web".to_owned()));
    assert_eq!(read(&mut tracker, 1).document.projects, ["tap"]);
}

#[test]
fn a_passage_becomes_an_issue_the_text_then_names() {
    let mut tracker = Tracker::new();
    tracker.done(Auth::Owner, new("Plan", "", &[]));
    let body = "- Busca no ⌘K\n- Resto";
    let at = body.find('\n').unwrap();
    let passage = Write::Document(DocumentWrite::IssueFromPassage {
        document: DocumentId(1),
        board: None,
        title: "Busca no ⌘K".to_owned(),
        body: body.to_owned(),
        at,
    });
    tracker.done(Auth::Owner, passage);

    let view = read(&mut tracker, 1);
    assert_eq!(view.document.body, "- Busca no ⌘K MOR-1\n- Resto");
    assert_eq!(view.issues.len(), 1);
    let issue = tracker.show(IssueKey(1));
    assert_eq!(issue.documents.len(), 1);
    assert_eq!(issue.description, "From mi://document/DOC-1");
}

#[test]
fn only_the_owner_deletes_and_a_number_is_not_given_again() {
    let mut tracker = Tracker::new();
    let token = tracker.token("planner", "tasks");
    tracker.done(
        token.clone(),
        new("Plan", "XMOR-1 and MOR-1x name nothing", &[]),
    );
    assert_eq!(read(&mut tracker, 1).issues, []);
    let reply = tracker.write(token, Write::Document(DocumentWrite::Delete(DocumentId(1))));
    assert_eq!(refused(&reply).0, ErrorCode::Denied);

    tracker.done(
        Auth::Owner,
        Write::Document(DocumentWrite::Delete(DocumentId(1))),
    );
    let message = tracker.done(Auth::Owner, new("Next", "", &[]));
    assert_eq!(message, "DOC-2");
}

#[test]
fn a_document_is_named_by_its_number_or_its_address() {
    for text in ["DOC-7", "doc-7", "mi://document/DOC-7"] {
        assert_eq!(text.parse::<DocumentId>(), Ok(DocumentId(7)));
    }
    assert_eq!(DocumentId(7).to_string(), "DOC-7");
    assert!("MOR-7".parse::<DocumentId>().is_err());
}

#[test]
fn an_edit_changes_only_what_it_brings_and_a_list_can_be_of_one_project() {
    let mut tracker = Tracker::new();
    let project = Write::CreateProject {
        name: "Web".to_owned(),
        color: ProjectColor::Blue,
    };
    tracker.done(Auth::Owner, project);
    tracker.done(Auth::Owner, new("Plan", "Text", &[]));
    tracker.done(Auth::Owner, new("Other", "", &[]));
    let edit = |title: Option<&str>, body: Option<&str>, projects: Option<&[&str]>| {
        Write::Document(DocumentWrite::Edit {
            document: DocumentId(1),
            title: title.map(str::to_owned),
            body: body.map(str::to_owned),
            projects: projects.map(|ids| ids.iter().map(|id| (*id).to_owned()).collect()),
        })
    };
    tracker.done(Auth::Owner, edit(None, None, Some(&["web"])));
    tracker.done(Auth::Owner, edit(Some("Roadmap"), Some("New text"), None));
    let document = read(&mut tracker, 1).document;
    assert_eq!(document.title, "Roadmap");
    assert_eq!(document.body, "New text");
    assert_eq!(document.projects, ["web"]);

    let of_web = Command::Read(Read::Documents(Some("web".to_owned())));
    let Reply::Documents(listed) = tracker.0.run(of_web) else {
        panic!("no list")
    };
    assert_eq!(listed.len(), 1);
}

#[test]
fn a_document_or_a_passage_that_is_not_there_is_refused() {
    let mut tracker = Tracker::new();
    let missing = Write::Document(DocumentWrite::Delete(DocumentId(9)));
    let reply = tracker.write(Auth::Owner, missing);
    assert_eq!(refused(&reply).0, ErrorCode::NotFound);

    tracker.done(Auth::Owner, new("Plan", "", &[]));
    let passage = Write::Document(DocumentWrite::IssueFromPassage {
        document: DocumentId(1),
        board: Some("tasks".to_owned()),
        title: "Search".to_owned(),
        body: "Short".to_owned(),
        at: 99,
    });
    let reply = tracker.write(Auth::Owner, passage);
    assert_eq!(refused(&reply).0, ErrorCode::Invalid);
}
