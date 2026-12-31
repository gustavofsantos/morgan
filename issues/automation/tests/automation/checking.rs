use morgan_issues_automation::{parse, problems, write};
use morgan_issues_model::{Access, AgentKind, Step, Trigger};

use crate::support::{REVIEW, boards};

fn found(yaml: &str) -> Vec<String> {
    problems(&parse(yaml).unwrap(), &boards())
}

#[test]
fn a_whole_automation_is_read_off_until_turned_on_and_written_back() {
    let automation = parse(REVIEW).unwrap();
    assert!(!automation.enabled);
    assert_eq!(
        automation.when,
        Trigger::Column {
            board: "delivery".into(),
            column: "review".into()
        }
    );
    let Step::Parallel(together) = &automation.steps[0] else {
        panic!("not parallel")
    };
    let Step::Agent(first) = &together[0] else {
        panic!("not an agent")
    };
    assert_eq!(
        (first.by, first.access),
        (AgentKind::Claude, Access::ReadCode)
    );
    assert_eq!(problems(&automation, &boards()), Vec::<String>::new());
    let again = parse(&write(&automation).unwrap()).unwrap();
    assert_eq!(again, automation);
}

#[test]
fn a_text_that_is_not_an_automation_says_what_is_wrong() {
    for (text, word) in [
        ("name: x", "when"),
        ("name: x\nwhen: manual\nsteps: []\nextra: 1", "extra"),
        ("name: x\nwhen: manual\nsteps:\n  - dance: now", "dance"),
    ] {
        let message = parse(text).unwrap_err();
        assert!(message.contains(word), "{message}");
    }
}

#[test]
fn what_is_named_must_be_there() {
    let yaml = r#"
name: " "
when:
  column: { board: delivery, column: nope }
steps:
  - move: later
  - comment: "{Nobody}"
  - file: { board: other, title: "" }
  - run: ""
"#;
    assert_eq!(
        found(yaml),
        [
            "the automation: the name is empty",
            "when: board `delivery` has no column `nope`",
            "steps 1: board `delivery` has no column `later`",
            "steps 2: {Nobody} is not an agent step before this one",
            "steps 3: there is no board `other`",
            "steps 3: the title is empty",
            "steps 4: the command is empty",
        ]
    );
    let manual = "name: x\nwhen: manual\nsteps:\n  - move: nope\n  - move: done";
    assert_eq!(found(manual), ["steps 1: no board has a column `nope`"]);
}

#[test]
fn a_schedule_needs_a_time_and_has_no_issue() {
    let yaml = |at: &str| {
        format!(
            "name: x\nwhen:\n  schedule: {{ days: [fri], at: \"{at}\" }}\nsteps:\n  - comment: hi"
        )
    };
    assert_eq!(
        found(&yaml("16:00")),
        ["steps 1: a schedule has no issue to act on"]
    );
    for wrong in ["24:00", "16:60", "4:00", "noon", "+4:00"] {
        assert_eq!(found(&yaml(wrong)).len(), 2, "{wrong}");
    }
}

#[test]
fn only_answers_already_given_can_be_quoted() {
    let yaml = r#"
name: x
when: manual
steps:
  - parallel:
      - agent: { name: A, prompt: go }
      - agent: { name: B, prompt: "after {A}" }
  - if:
      step: A
      says: fail
      then:
        - agent: { name: C, prompt: "fix {B}" }
      otherwise:
        - comment: "{C}"
  - ask: { question: "Keep {C}?", yes: [ { agent: { name: A, prompt: again } } ] }
  - if: { step: Z, says: "" }
  - parallel: []
"#;
    assert_eq!(
        found(yaml),
        [
            "steps 1.2: {A} is not an agent step before this one",
            "steps 2 otherwise 1: {C} is not an agent step before this one",
            "steps 3: {C} is not an agent step before this one",
            "steps 3 yes 1: two agent steps are named `A`",
            "steps 4: `Z` is not an agent step before this one",
            "steps 4: the words to look for is empty",
            "steps 4: add a step to one of its answers",
            "steps 5: nothing runs in it",
        ]
    );
}

#[test]
fn an_automation_stays_small() {
    let many = "  - run: ls\n".repeat(51);
    let yaml = format!("name: x\nwhen: manual\nsteps:\n{many}");
    assert_eq!(found(&yaml), ["it has more than 50 steps"]);
    let none = "name: x\nwhen: manual\nsteps: []";
    assert_eq!(found(none), ["add at least one step"]);
    let nested = |times: usize| {
        let mut step = "{ run: ls }".to_owned();
        for _ in 0..times {
            step = format!("{{ parallel: [ {step} ] }}");
        }
        found(&format!("name: x\nwhen: manual\nsteps: [ {step} ]"))
    };
    assert_eq!(nested(3), Vec::<String>::new());
    assert_eq!(nested(4), ["steps 1.1.1.1.1: steps are nested too deeply"]);
}

#[test]
fn what_a_run_could_not_carry_out_safely_is_said() {
    let yaml = r#"
name: x
when: { schedule: { at: "09:00" } }
steps:
  - agent: { name: A, by: cursor, access: edit_code, prompt: change it }
  - ask: { question: "Sure?", yes: [ { run: "echo {A} ${HOME}" } ] }
"#;
    assert_eq!(
        found(yaml),
        [
            "steps 1: Cursor cannot change code without running commands; use run_commands",
            "steps 2: a schedule has no issue to act on",
            "steps 2 yes 1: a command cannot quote {A}",
        ]
    );
}

#[test]
fn a_column_closed_to_agents_is_closed_to_runs() {
    let mut boards = boards();
    for column in &mut boards[0].columns {
        column.agents_can_move_here = column.id != "done";
    }
    for when in ["manual", "{ column: { board: delivery, column: review } }"] {
        let yaml = format!("name: x\nwhen: {when}\nsteps:\n  - move: done\n");
        let automation = parse(&yaml).unwrap();
        assert_eq!(
            problems(&automation, &boards),
            ["steps 1: only you can move issues to `done`"]
        );
    }
}

#[test]
fn a_misspelled_key_of_a_trigger_is_refused() {
    for when in [
        "{ schedule: { day: [fri], at: \"16:00\" } }",
        "{ column: { board: delivery, column: review, extra: done } }",
    ] {
        let yaml = format!("name: x\nwhen: {when}\nsteps:\n  - run: ls\n");
        assert!(parse(&yaml).is_err(), "{when}");
    }
}

#[test]
fn braces_that_name_nothing_quote_nothing() {
    let yaml = r#"
name: x
when: manual
steps:
  - agent: { name: Code review-1, prompt: 'Answer as {"a": 1}' }
  - comment: "awk '{print $1}' and ${HOME} and {Code review-1}"
  - run: "echo ${HOME} | awk '{print $1}'"
"#;
    assert_eq!(found(yaml), Vec::<String>::new());
}

#[test]
fn two_agent_steps_never_share_a_name() {
    let yaml = r#"
name: x
when: manual
steps:
  - parallel:
      - agent: { name: A, prompt: one }
      - agent: { name: A, prompt: two }
  - ask: { question: Sure?, yes: [ { agent: { name: B, prompt: one } } ] }
  - agent: { name: B, prompt: two }
  - agent: { name: "C (old)", prompt: two }
"#;
    assert_eq!(
        found(yaml),
        [
            "steps 1.2: two agent steps are named `A`",
            "steps 3: two agent steps are named `B`",
            "steps 4: a name takes only letters, digits, spaces, - and _",
        ]
    );
}

#[test]
fn the_name_has_to_be_one_that_can_sign() {
    for name in ["owner", "a name much longer than forty characters in all"] {
        let yaml = format!("name: {name}\nwhen: manual\nsteps:\n  - run: ls\n");
        assert_eq!(found(&yaml).len(), 1, "{name}");
    }
}
