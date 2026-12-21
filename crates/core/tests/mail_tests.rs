mod support;

use morgan_core::{Core, CoreError, Ctx, Post};
use morgan_protocol::{Agent, AgentInit, AgentOutput, AgentPatch, Author, Command, Layout};
use support::{claude, core, me};

fn agent(core: &mut Core, name: &str, mailbox: &str) -> Agent {
    core.create_agent(
        &me(),
        AgentInit {
            name: name.into(),
            mailbox: mailbox.into(),
            repositories: vec!["/src/billing".into(), "/src/shared".into()],
            ..Default::default()
        },
    )
    .unwrap()
    .value
}

/// A variable a run's command reads.
fn var<'a>(run: &'a morgan_core::RunInput, name: &str) -> &'a str {
    run.env
        .iter()
        .find(|(found, _)| found == name)
        .map_or_else(|| panic!("no {name}"), |(_, value)| value.as_str())
}

/// Reads what Claude Code printed.
fn parse(failed: Option<&str>, stdout: &str, stderr: &str) -> morgan_core::Reply {
    morgan_core::parse_reply(&AgentOutput::default(), failed, stdout, stderr)
}

fn post(core: &mut Core, ctx: &Ctx, to: &str, thread: Option<&str>, body: &str) -> String {
    core.post_message(
        ctx,
        Post {
            agent: to.into(),
            thread: thread.map(str::to_owned),
            subject: Some("Refund flow".into()),
            body: body.into(),
            ..Post::default()
        },
    )
    .unwrap()
    .value
    .thread_id
}

#[test]
fn agents_have_unique_mailboxes_and_only_the_person_manages_them() {
    let (mut core, events) = core();
    let first = agent(&mut core, "Agent A", "#billing-api");
    assert_eq!(first.mailbox, "billing-api");
    assert_eq!(first.command, morgan_core::DEFAULT_COMMAND);
    assert_eq!(first.output, AgentOutput::default());
    assert!(first.address.starts_with("morgan://agent/"));
    assert_eq!(events.take()[0].mailboxes, std::slice::from_ref(&first.id));
    let taken = core.create_agent(
        &me(),
        AgentInit {
            name: "Other".into(),
            mailbox: "billing-api".into(),
            ..Default::default()
        },
    );
    assert!(matches!(taken, Err(CoreError::Invalid(_))));
    let bad = core.create_agent(
        &me(),
        AgentInit {
            name: "Other".into(),
            mailbox: "no spaces".into(),
            ..Default::default()
        },
    );
    assert!(matches!(bad, Err(CoreError::Invalid(_))));
    let denied = core.create_agent(
        &claude(),
        AgentInit {
            name: "Other".into(),
            mailbox: "other".into(),
            ..Default::default()
        },
    );
    assert!(denied.is_err());
    let patch = AgentPatch {
        name: Some("Agent B".into()),
        model: Some(Some("claude-sonnet-5-5".into())),
        ..Default::default()
    };
    let changed = core.update_agent(&me(), &first.id, patch).unwrap().value;
    assert_eq!(changed.name, "Agent B");
    assert_eq!(changed.model.as_deref(), Some("claude-sonnet-5-5"));
    core.remove_agent(&me(), &first.id).unwrap();
    assert!(core.list_agents(&me()).unwrap().is_empty());
    agent(&mut core, "Again", "billing-api");
}

#[test]
fn a_message_from_the_person_wakes_the_agent_and_needs_no_one() {
    let (mut core, events) = core();
    let a = agent(&mut core, "Agent A", "billing-api");
    let thread = post(
        &mut core,
        &me(),
        "#billing-api",
        None,
        "Can you check the refund?",
    );
    assert_eq!(events.wakes(), [(a.id.clone(), thread.clone())]);
    let list = core.list_threads(&me(), None).unwrap();
    assert_eq!(list[0].mailbox, "billing-api");
    assert!(!list[0].needs_you);
    let as_agent = Ctx::agent("Agent A", "conn-9");
    post(&mut core, &as_agent, &a.id, Some(&thread), "Done.");
    assert!(
        events.wakes().is_empty(),
        "the agent's own message wakes no one"
    );
    let list = core.list_threads(&me(), Some("billing-api")).unwrap();
    assert!(list[0].needs_you);
    assert_eq!(list[0].count, 2);
    core.resolve_thread(&me(), &thread, true).unwrap();
    assert!(!core.list_threads(&me(), None).unwrap()[0].needs_you);
    post(&mut core, &me(), &a.id, Some(&thread), "One more thing");
    let opened = core.open_thread(&me(), &thread).unwrap();
    assert!(opened.thread.resolved_at.is_none());
    assert_eq!(opened.messages.len(), 3);
}

#[test]
fn a_new_thread_needs_a_subject_and_a_body() {
    let (mut core, _) = core();
    agent(&mut core, "Agent A", "billing-api");
    let empty = core.post_message(
        &me(),
        Post {
            agent: "billing-api".into(),
            body: "Hi".into(),
            ..Default::default()
        },
    );
    assert!(matches!(empty, Err(CoreError::Invalid(_))));
    let no_body = core.post_message(
        &me(),
        Post {
            agent: "billing-api".into(),
            subject: Some("Hi".into()),
            body: "  ".into(),
            ..Default::default()
        },
    );
    assert!(matches!(no_body, Err(CoreError::Invalid(_))));
}

#[test]
fn mailbox_items_are_read_by_address_and_not_archived() {
    let (mut core, _) = core();
    let a = agent(&mut core, "Agent A", "billing-api");
    let thread = post(&mut core, &me(), "billing-api", None, "Hello");
    let read = core
        .execute(
            &claude(),
            Command::Read {
                uri: format!("morgan://thread/{thread}"),
            },
        )
        .unwrap();
    assert_eq!(read["thread"]["subject"], "Refund flow");
    let item = core
        .execute(
            &me(),
            Command::Read {
                uri: a.address.clone(),
            },
        )
        .unwrap();
    assert_eq!(item["mailbox"], "billing-api");
    assert!(
        core.execute(&me(), Command::Archive { uri: a.address })
            .is_err()
    );
    let board = core
        .create_board(&me(), "Loja", Layout::Whiteboard)
        .unwrap()
        .value;
    let holding = support::holding(&mut core, &claude(), &board.id);
    assert!(
        core.resolve_thread(&holding, &thread, true).is_ok(),
        "any client writes to a mailbox"
    );
}

#[test]
fn a_forward_carries_the_thread_and_the_note() {
    let (mut core, events) = core();
    agent(&mut core, "Agent A", "billing-api");
    let b = agent(&mut core, "Agent B", "payments");
    let source = post(&mut core, &me(), "billing-api", None, "The refund fails");
    events.wakes();
    let forwarded = core
        .forward_thread(
            &me(),
            &source,
            "payments",
            "Can you look at the gateway side?",
        )
        .unwrap()
        .value;
    assert_eq!(forwarded.forwarded_from.as_deref(), Some(source.as_str()));
    assert_eq!(events.wakes(), [(b.id.clone(), forwarded.id.clone())]);
    let opened = core.open_thread(&me(), &forwarded.id).unwrap();
    assert_eq!(
        opened.forwarded.unwrap().messages[0].body,
        "The refund fails"
    );
    let run = core
        .start_run(&me(), &b.id, &forwarded.id)
        .unwrap()
        .unwrap();
    let prompt = var(&run, "MORGAN_PROMPT");
    assert!(prompt.contains("Forwarded from #billing-api"), "{prompt}");
    assert!(
        prompt.contains("Forwarding note: Can you look at the gateway side?"),
        "{prompt}"
    );
}

#[test]
fn a_run_starts_a_session_with_the_instructions() {
    let (mut core, events) = core();
    let a = agent(&mut core, "Agent A", "billing-api");
    let thread = post(&mut core, &me(), "billing-api", None, "Check the refund");
    let run = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    assert_eq!(
        run.command,
        "claude -p \"$MORGAN_PROMPT\" --output-format json --append-system-prompt \
         \"$MORGAN_INSTRUCTIONS\" --add-dir \"$MORGAN_REPO_2\""
    );
    let prompt = var(&run, "MORGAN_PROMPT");
    assert!(prompt.contains("Subject: Refund flow"));
    assert!(prompt.contains("From the person:\nCheck the refund"));
    assert!(var(&run, "MORGAN_INSTRUCTIONS").contains("#billing-api"));
    assert!(var(&run, "MORGAN_PROMPT_FULL").starts_with(var(&run, "MORGAN_INSTRUCTIONS")));
    assert_eq!(var(&run, "MORGAN_SESSION"), "");
    assert_eq!(var(&run, "MORGAN_REPO_2"), "/src/shared");
    assert_eq!(var(&run, "MORGAN_REPOS"), "/src/billing:/src/shared");
    assert_eq!(var(&run, "MORGAN_MAILBOX"), "billing-api");
    assert_eq!(
        var(&run, "MORGAN_THREAD"),
        format!("morgan://thread/{thread}")
    );
    assert_eq!(run.dir.as_deref(), Some("/src/billing"));
    let works = events.works();
    assert_eq!(works[0].board, a.id);
    assert!(works[0].ended_at.is_none());
}

#[test]
fn a_run_resumes_the_session_and_posts_the_answer() {
    let (mut core, events) = core();
    let a = agent(&mut core, "Agent A", "billing-api");
    let thread = post(&mut core, &me(), "billing-api", None, "Check the refund");
    let run = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    post(&mut core, &me(), &a.id, Some(&thread), "Also the invoice");
    let reply = parse(None, r#"{"result":"Fixed","session_id":"s-1"}"#, "");
    let written = core.finish_run(&me(), &run, reply).unwrap().value;
    assert_eq!(
        written.author,
        Author::Agent {
            name: "Agent A".into()
        }
    );
    assert!(events.works().last().unwrap().ended_at.is_some());
    assert_eq!(
        core.list_agents(&me()).unwrap()[0].session.as_deref(),
        Some("s-1")
    );
    let next = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    assert!(next.command.contains("--resume \"$MORGAN_SESSION\""));
    assert!(!next.command.contains("--append-system-prompt"));
    assert_eq!(var(&next, "MORGAN_SESSION"), "s-1");
    assert_eq!(
        var(&next, "MORGAN_PROMPT_FULL"),
        var(&next, "MORGAN_PROMPT")
    );
    assert!(var(&next, "MORGAN_PROMPT").contains("Also the invoice"));
    assert!(!var(&next, "MORGAN_PROMPT").contains("Check the refund"));
    let reply = parse(None, r#"{"result":"Done too"}"#, "");
    core.finish_run(&me(), &next, reply).unwrap();
    assert!(core.start_run(&me(), &a.id, &thread).unwrap().is_none());
}

#[test]
fn a_failed_run_says_why_in_the_thread() {
    let failed = parse(Some("exit code 1"), "", "error: not logged in");
    assert!(failed.text.starts_with("The run failed (exit code 1):"));
    assert!(failed.text.contains("not logged in"));
    let unstarted = parse(Some(""), "", "could not start `claude`");
    assert!(unstarted.text.starts_with("The run failed:"));
    let garbage = parse(None, "not json", "");
    assert!(garbage.text.contains("not json"));
    assert!(garbage.session.is_none());
    let said_failed = parse(
        None,
        r#"{"result":"Credit balance too low","is_error":true}"#,
        "",
    );
    assert!(said_failed.failed);
    let empty = parse(Some("exit code 1"), "", "");
    assert_eq!(
        empty.text,
        "The run failed (exit code 1) and printed nothing."
    );
}

#[test]
fn a_failed_run_leaves_the_messages_for_the_next_one() {
    let (mut core, _) = core();
    let a = agent(&mut core, "Agent A", "billing-api");
    let thread = post(&mut core, &me(), "billing-api", None, "Check the refund");
    let first = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    let failed = parse(Some("exit code 1"), "", "not logged in");
    core.finish_run(&me(), &first, failed).unwrap();
    post(&mut core, &me(), &a.id, Some(&thread), "Try again");
    let second = core.start_run(&me(), &a.id, &thread).unwrap().unwrap();
    let prompt = var(&second, "MORGAN_PROMPT");
    assert!(prompt.contains("Check the refund"));
    assert!(prompt.contains("Try again"));
    assert!(!prompt.contains("not logged in"));
    assert!(second.command.contains("--append-system-prompt"));
    let worked = parse(None, r#"{"result":"Done","session_id":"s-1"}"#, "");
    core.finish_run(&me(), &second, worked).unwrap();
    assert!(core.start_run(&me(), &a.id, &thread).unwrap().is_none());
}

#[test]
fn a_bad_template_is_refused_when_saved() {
    let (mut core, _) = core();
    let a = agent(&mut core, "Agent A", "billing-api");
    let patch = AgentPatch {
        template: Some("{{ subject ".into()),
        session: Some(None),
        ..Default::default()
    };
    assert!(matches!(
        core.update_agent(&me(), &a.id, patch),
        Err(CoreError::Invalid(_))
    ));
    let thread = post(&mut core, &me(), "billing-api", None, "Hi");
    assert!(core.start_run(&me(), "gone", &thread).unwrap().is_none());
}

fn ticket(to: &str, key: &str, once: &str, body: &str) -> Post {
    Post {
        agent: to.into(),
        key: Some(key.into()),
        once: Some(once.into()),
        subject: Some("SUP-123 · Boleto gerado em dobro".into()),
        body: body.into(),
        ..Post::default()
    }
}

#[test]
fn a_key_keeps_one_thread_per_ticket_and_once_posts_only_once() {
    let (mut core, _) = core();
    let triage = agent(&mut core, "Triage agent", "sup-triage");
    let worker = agent(&mut core, "Worker", "sup-worker");
    let runner = claude();
    let first = core
        .send_mail(
            &runner,
            ticket(
                "sup-triage",
                "jira:SUP-123",
                "jira:SUP-123@14:02",
                "Cliente pagou duas vezes.",
            ),
        )
        .unwrap();
    assert_eq!(first.mailbox, "#sup-triage");
    assert_eq!(first.key.as_deref(), Some("jira:SUP-123"));
    assert!(first.created && !first.duplicate);

    let repeated = core
        .send_mail(
            &runner,
            ticket(
                "#sup-triage",
                "jira:SUP-123",
                "jira:SUP-123@14:02",
                "Cliente pagou duas vezes.",
            ),
        )
        .unwrap();
    assert!(repeated.duplicate && !repeated.created);
    assert_eq!(
        (repeated.thread.as_str(), repeated.message.as_str()),
        (first.thread.as_str(), first.message.as_str())
    );

    let thread_id = first
        .thread
        .trim_start_matches("morgan://thread/")
        .to_owned();
    core.resolve_thread(&me(), &thread_id, true).unwrap();
    let updated = core
        .send_mail(
            &runner,
            ticket(
                &triage.address,
                "jira:SUP-123",
                "jira:SUP-123@15:30",
                "O cliente respondeu.",
            ),
        )
        .unwrap();
    assert_eq!(updated.thread, first.thread);
    assert!(!updated.created && !updated.duplicate);
    let content = core.open_thread(&me(), &thread_id).unwrap();
    assert_eq!(
        content.thread.resolved_at, None,
        "a new message opens the thread again"
    );
    assert_eq!(content.messages.len(), 2);
    assert_eq!(
        content.messages[1].once.as_deref(),
        Some("jira:SUP-123@15:30")
    );

    // The same key in another mailbox is another thread; the same once there is a new message.
    let elsewhere = core
        .send_mail(
            &runner,
            ticket(
                &worker.mailbox,
                "jira:SUP-123",
                "jira:SUP-123@14:02",
                "Trabalho.",
            ),
        )
        .unwrap();
    assert!(elsewhere.created && !elsewhere.duplicate);
    assert_ne!(elsewhere.thread, first.thread);
}

#[test]
fn a_keyed_thread_without_a_subject_takes_its_key_and_bad_keys_are_refused() {
    let (mut core, _) = core();
    agent(&mut core, "Triage agent", "sup-triage");
    let sent = core
        .send_mail(
            &claude(),
            Post {
                subject: None,
                ..ticket("sup-triage", "jira:SUP-9", "x", "Oi")
            },
        )
        .unwrap();
    let id = sent
        .thread
        .trim_start_matches("morgan://thread/")
        .to_owned();
    assert_eq!(
        core.open_thread(&me(), &id).unwrap().thread.subject,
        "jira:SUP-9"
    );
    let spaced = core.send_mail(&claude(), ticket("sup-triage", "jira SUP-9", "y", "Oi"));
    assert!(matches!(spaced, Err(CoreError::Invalid(_))));
    let blank_once = core.send_mail(&claude(), ticket("sup-triage", "jira:SUP-9", " ", "Oi"));
    assert!(matches!(blank_once, Err(CoreError::Invalid(_))));
    let both = core.send_mail(
        &claude(),
        Post {
            thread: Some(id),
            ..ticket("sup-triage", "jira:SUP-9", "z", "Oi")
        },
    );
    assert!(matches!(both, Err(CoreError::Invalid(_))));
    let missing = core.send_mail(&claude(), ticket("nope", "jira:SUP-9", "z", "Oi"));
    assert!(matches!(missing, Err(CoreError::NotFound(_))));
}
