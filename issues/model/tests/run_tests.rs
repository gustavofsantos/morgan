//! When a run of an automation is over.

use morgan_issues_model::RunState;

#[test]
fn a_run_is_over_once_done_failed_or_stopped() {
    use RunState::{Done, Failed, Running, Stopped, Waiting};
    let ended = [Running, Waiting, Done, Failed, Stopped].map(RunState::ended);
    assert_eq!(ended, [false, false, true, true, true]);
}
