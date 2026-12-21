mod support;

use morgan_core::{Core, CoreError, Post};
use morgan_protocol::{AgentInit, Command, Layout, Project, ProjectInit, ProjectPatch};
use support::{claude, core, me};

fn project(core: &mut Core, name: &str) -> Project {
    core.create_project(
        &me(),
        ProjectInit {
            name: name.into(),
            description: Some("  Invoicing and charging.  ".into()),
        },
    )
    .unwrap()
    .value
}

#[test]
fn projects_are_listed_by_name_and_only_the_person_makes_them() {
    let (mut core, events) = core();
    let billing = project(&mut core, "Billing");
    project(&mut core, "checkout");
    assert!(billing.address.starts_with("morgan://project/"));
    assert_eq!(billing.description, "Invoicing and charging.");
    assert_eq!(events.take()[0].projects, std::slice::from_ref(&billing.id));
    let names: Vec<String> = core
        .list_projects(&me())
        .unwrap()
        .into_iter()
        .map(|p| p.name)
        .collect();
    assert_eq!(names, ["Billing", "checkout"]);
    let by_agent = core.create_project(
        &claude(),
        ProjectInit {
            name: "Mine".into(),
            description: None,
        },
    );
    assert!(matches!(by_agent, Err(CoreError::Invalid(_))));
    let blank = core.create_project(&me(), ProjectInit::default());
    assert!(matches!(blank, Err(CoreError::Invalid(_))));
}

#[test]
fn links_are_kept_once_in_order_and_read_by_address() {
    let (mut core, _) = core();
    let billing = project(&mut core, "Billing");
    let board = core
        .create_board(&me(), "Invoices", Layout::Whiteboard)
        .unwrap()
        .value;
    let linked = core
        .update_project(
            &me(),
            &billing.id,
            ProjectPatch {
                name: Some(" Billing team ".into()),
                repositories: Some(vec![
                    "/src/a ".into(),
                    "".into(),
                    "/src/a".into(),
                    "/src/b".into(),
                ]),
                items: Some(vec![board.address.clone()]),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    assert_eq!(linked.name, "Billing team");
    assert_eq!(linked.repositories, ["/src/a", "/src/b"]);
    let read = core
        .execute(
            &claude(),
            Command::Read {
                uri: billing.address.clone(),
            },
        )
        .unwrap();
    assert_eq!(read["kind"], "project");
    assert_eq!(read["items"][0], board.address);
    assert!(
        core.execute(
            &me(),
            Command::Archive {
                uri: billing.address
            }
        )
        .is_err()
    );
}

#[test]
fn archiving_hides_a_project_and_undo_brings_it_back() {
    let (mut core, _) = core();
    let billing = project(&mut core, "Billing");
    let archived = core.archive_project(&me(), &billing.id).unwrap();
    assert!(core.list_projects(&me()).unwrap().is_empty());
    assert!(core.archive_project(&me(), &billing.id).is_err());
    core.execute(
        &me(),
        Command::Undo {
            change: archived.change.id,
        },
    )
    .unwrap();
    assert_eq!(core.list_projects(&me()).unwrap().len(), 1);
}

#[test]
fn an_agent_run_knows_its_projects() {
    let (mut core, _) = core();
    let agent = core
        .create_agent(
            &me(),
            AgentInit {
                name: "Agent A".into(),
                mailbox: "billing-api".into(),
                instructions: Some("You work on {{ project }}.".into()),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    for name in ["Billing", "Platform"] {
        let id = project(&mut core, name).id;
        core.update_project(
            &me(),
            &id,
            ProjectPatch {
                agents: Some(vec![agent.id.clone()]),
                ..Default::default()
            },
        )
        .unwrap();
    }
    let thread = core
        .post_message(
            &me(),
            Post {
                agent: "billing-api".into(),
                thread: None,
                subject: Some("Refund".into()),
                body: "Hi".into(),
                ..morgan_core::Post::default()
            },
        )
        .unwrap()
        .value
        .thread_id;
    let run = core.start_run(&me(), &agent.id, &thread).unwrap().unwrap();
    assert!(
        run.env
            .iter()
            .any(|(name, value)| name == "MORGAN_INSTRUCTIONS"
                && value == "You work on Billing, Platform.")
    );
}
