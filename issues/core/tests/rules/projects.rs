//! Projects and the issues that point at them.

use crate::support::{Tracker, refused};
use morgan_issues_model::{Auth, ErrorCode, IssueKey, IssuePatch, ProjectColor, Write};

fn create(name: &str) -> Write {
    Write::CreateProject {
        name: name.to_owned(),
        color: ProjectColor::Pink,
    }
}

fn assign(project: &str) -> Write {
    Write::EditIssue {
        issue: IssueKey(1),
        patch: IssuePatch {
            project: Some(project.to_owned()),
            ..IssuePatch::default()
        },
    }
}

#[test]
fn an_issue_points_at_a_project_and_outlives_it() {
    let mut tracker = Tracker::new();
    tracker.file(Auth::Owner, "One");
    tracker.done(Auth::Owner, create("Web shop"));
    let reply = tracker.write(Auth::Owner, assign("nowhere"));
    assert_eq!(refused(&reply).0, ErrorCode::Invalid);

    tracker.done(Auth::Owner, assign("web-shop"));
    assert_eq!(
        tracker.show(IssueKey(1)).project.as_deref(),
        Some("web-shop")
    );
    tracker.done(Auth::Owner, assign(""));
    assert_eq!(tracker.show(IssueKey(1)).project, None);

    tracker.done(Auth::Owner, assign("web-shop"));
    tracker.done(Auth::Owner, Write::RemoveProject("web-shop".to_owned()));
    assert_eq!(tracker.show(IssueKey(1)).project, None);
}

#[test]
fn only_the_owner_changes_projects_and_an_agent_may_assign_one() {
    let mut tracker = Tracker::new();
    tracker.file(Auth::Owner, "One");
    tracker.done(Auth::Owner, create("Web"));
    let token = tracker.token("sorter", "tasks");
    let edit = Write::EditProject {
        project: "web".to_owned(),
        name: Some("Site".to_owned()),
        color: None,
    };
    for write in [
        create("Other"),
        edit.clone(),
        Write::RemoveProject("web".into()),
    ] {
        let reply = tracker.write(token.clone(), write);
        assert_eq!(refused(&reply).0, ErrorCode::Denied);
    }
    tracker.done(token, assign("web"));
    tracker.done(Auth::Owner, edit);
}
