//! Where a step sits in an automation, and changing the step there.

use morgan_issues_model::{Access, Step};

/// A list of steps inside a step.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Branch {
    Together,
    Then,
    Otherwise,
    Yes,
    No,
}

/// The way from an automation's steps down to one list: at each step, which of its lists.
pub(crate) type ListPath = Vec<(usize, Branch)>;

pub(crate) fn list_at<'a>(
    steps: &'a mut Vec<Step>,
    path: &[(usize, Branch)],
) -> Option<&'a mut Vec<Step>> {
    let Some((&(place, branch), rest)) = path.split_first() else {
        return Some(steps);
    };
    let inner = match (steps.get_mut(place)?, branch) {
        (Step::Parallel(together), Branch::Together) => together,
        (Step::If(condition), Branch::Then) => &mut condition.then,
        (Step::If(condition), Branch::Otherwise) => &mut condition.otherwise,
        (Step::Ask(ask), Branch::Yes) => &mut ask.yes,
        (Step::Ask(ask), Branch::No) => &mut ask.no,
        _ => return None,
    };
    list_at(inner, rest)
}

/// Puts the step at `place` of the list, or at its end when there is no place.
pub(crate) fn put(
    steps: &mut Vec<Step>,
    path: &[(usize, Branch)],
    place: Option<usize>,
    step: Step,
) {
    let Some(list) = list_at(steps, path) else {
        return;
    };
    match place.and_then(|place| list.get_mut(place)) {
        Some(found) => *found = step,
        None => list.push(step),
    }
}

pub(crate) fn remove(steps: &mut Vec<Step>, path: &[(usize, Branch)], place: usize) {
    if let Some(list) = list_at(steps, path)
        && place < list.len()
    {
        list.remove(place);
    }
}

/// Leaves the agent of that name able to read and no more, wherever it is.
pub(crate) fn read_only(steps: &mut [Step], name: &str) {
    for step in steps {
        match step {
            Step::Agent(agent) => {
                if agent.name == name {
                    agent.access = Access::ReadCode;
                }
            }
            Step::Parallel(steps) => read_only(steps, name),
            Step::If(condition) => {
                read_only(&mut condition.then, name);
                read_only(&mut condition.otherwise, name);
            }
            Step::Ask(ask) => {
                read_only(&mut ask.yes, name);
                read_only(&mut ask.no, name);
            }
            Step::Move(_) | Step::Comment(_) | Step::File(_) | Step::Run(_) => {}
        }
    }
}

/// The names of the agent steps, whose answers a condition can look at.
pub(crate) fn agent_names(steps: &[Step]) -> Vec<String> {
    let mut names = Vec::new();
    for step in steps {
        match step {
            Step::Agent(agent) => names.push(agent.name.clone()),
            Step::Parallel(steps) => names.extend(agent_names(steps)),
            Step::If(condition) => {
                names.extend(agent_names(&condition.then));
                names.extend(agent_names(&condition.otherwise));
            }
            Step::Ask(ask) => {
                names.extend(agent_names(&ask.yes));
                names.extend(agent_names(&ask.no));
            }
            Step::Move(_) | Step::Comment(_) | Step::File(_) | Step::Run(_) => {}
        }
    }
    names
}
