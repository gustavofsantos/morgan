//! What an automation says about itself.

use morgan_issues_model::{Step, needs_issue};

#[test]
fn a_run_needs_an_issue_when_a_step_acts_on_one() {
    let command = Step::Run("ls".to_owned());
    assert!(!needs_issue(std::slice::from_ref(&command)));
    let inside = Step::Parallel(vec![command, Step::Comment("done".to_owned())]);
    assert!(needs_issue(&[inside]));
}
