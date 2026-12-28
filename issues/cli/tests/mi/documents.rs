use crate::support::Mi;

#[test]
fn an_agent_writes_a_plan_that_its_issue_points_back_to() {
    let mi = Mi::new();
    assert_eq!(mi.ok(&["doc", "list"]), "no documents\n");
    let token = mi.token("planner", "mi://board/tasks");
    mi.ok(&["issue", "create", "--token", &token, "--title", "Try it"]);
    let file = mi.dir().join("plan.md");
    std::fs::write(&file, "## Plan\n\nTry it first: MOR-1\n").unwrap();
    let path = file.to_str().unwrap();

    let refusal = mi.refused(&["doc", "create", "--title", "Plan"]);
    assert!(refusal.contains("writing needs a token"), "{refusal}");
    let created = mi.ok(&["doc", "create", "--title", "Plan", "--token", &token]);
    assert_eq!(created, "✓ DOC-1\n");
    mi.ok(&["doc", "write", "DOC-1", path, "--token", &token]);

    let shown = mi.ok(&["doc", "show", "mi://document/DOC-1"]);
    assert!(shown.contains("- MOR-1 Try it"), "{shown}");
    assert!(shown.contains("Try it first: MOR-1"), "{shown}");
    let issue = mi.ok(&["issue", "show", "MOR-1"]);
    assert!(issue.contains("documents:\nDOC-1 Plan"), "{issue}");
    assert_eq!(mi.ok(&["doc", "list"]), "DOC-1 Plan\n");
    let missing = mi.refused(&["doc", "show", "DOC-9"]);
    assert!(missing.contains("no document DOC-9"), "{missing}");
}
