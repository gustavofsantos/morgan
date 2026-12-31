use morgan_issues_model::{BoardView, ColumnMark, ColumnView};

/// The review crew of the design: every kind of step but a question and a condition.
pub(crate) const REVIEW: &str = r#"
name: Review crew
when:
  column: { board: delivery, column: review }
steps:
  - parallel:
      - agent: { name: Correctness, prompt: Find bugs. }
      - agent: { name: Security, by: cursor, prompt: Look for secrets. }
      - agent: { name: Tests, access: run_commands, prompt: Run the tests. }
  - agent: { name: Findings, prompt: "Join {Correctness}, {Security} and {Tests}." }
  - comment: "{Findings}"
  - move: done
"#;

pub(crate) fn boards() -> Vec<BoardView> {
    vec![board("delivery", &["backlog", "review", "done"])]
}

pub(crate) fn board(id: &str, columns: &[&str]) -> BoardView {
    let column = |&id: &&str| ColumnView {
        id: id.into(),
        name: id.into(),
        purpose: String::new(),
        enter_when: String::new(),
        leave_when: String::new(),
        requires_comment: false,
        agents_can_move_here: true,
        mark: ColumnMark::default(),
        chosen_mark: ColumnMark::default(),
        cards: Vec::new(),
    };
    BoardView {
        id: id.into(),
        name: id.into(),
        purpose: String::new(),
        create_when: String::new(),
        new_issues_start_in: "backlog".into(),
        done_column: "done".into(),
        columns: columns.iter().map(column).collect(),
    }
}
