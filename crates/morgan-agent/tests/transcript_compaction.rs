//! Compaction (#72) with the scripted provider and a small fake window: what a compacted request
//! sends, that the store keeps every item, and that a failed summary drops nothing.

use std::borrow::Cow;

use morgan_agent::{
    agent::{
        AgentEvent, AssistantItem, Attachment, Compaction, Item, Prompt, ProviderError,
        ProviderErrorKind, RunError, RunState, Settings, ToolCall, ToolDefinition, ToolOutcome,
    },
    compaction::{
        SUMMARY_PREFIX, SUMMARY_REQUEST, Steps, cut, estimate, request_view, steps, summary_request,
    },
    run::{Run, replayable},
    scripted::{Reply, Script, ScriptedProvider},
    session::{RunOptions, create_session, load_transcript, run_session_turn_with_control},
    tools::{NoTools, ToolSet},
};
use serde_json::{Value, json};

/// Small enough that a few long items pass the threshold (800 tokens).
const WINDOW: u64 = 1_000;

fn settings() -> Settings {
    Settings {
        model: "scripted".into(),
        instructions: None,
        reasoning_effort: None,
        budget: Default::default(),
    }
}

fn user(text: &str) -> Item {
    Item::User(Prompt {
        text: text.into(),
        attachments: Vec::new(),
    })
}

fn prompt(text: &str) -> Prompt {
    Prompt {
        text: text.into(),
        attachments: Vec::new(),
    }
}

fn answer(text: &str) -> Item {
    Item::Assistant(AssistantItem::Text {
        text: text.into(),
        item_id: format!("a-{}", text.len()),
        cut_off: false,
    })
}

fn call(id: &str) -> Item {
    Item::Assistant(AssistantItem::ToolCall(ToolCall {
        id: id.into(),
        name: "board.read".into(),
        arguments: json!({"board": "Spring catalogue"}),
    }))
}

fn result(id: &str, body: Value) -> Item {
    Item::ToolResult {
        call_id: id.into(),
        outcome: ToolOutcome::Success(body),
    }
}

/// A turn whose tool output is about 1 000 tokens: trimming it is enough.
fn tool_heavy_turn() -> Vec<Item> {
    vec![
        user("Check the spring catalogue cards."),
        call("c1"),
        result("c1", json!({"cards": "mug, apron, napkin. ".repeat(200)})),
        answer("Checked forty cards; three need photos."),
    ]
}

/// A turn whose answer is about 1 000 tokens of text: only a summary helps.
fn talk_heavy_turn() -> Vec<Item> {
    vec![
        user("Draft the returns FAQ for the shop."),
        answer(&"Returns are free within thirty days for unused items. ".repeat(75)),
    ]
}

/// Items as JSON, to compare them with a readable diff (`Item` has no `Debug`, by design).
fn js<'a>(items: impl IntoIterator<Item = &'a Item>) -> Vec<Value> {
    items
        .into_iter()
        .map(|item| serde_json::to_value(item).unwrap())
        .collect()
}

fn texts(items: &[Item]) -> Vec<String> {
    items
        .iter()
        .map(|item| match item {
            Item::User(prompt) => format!("user: {}", prompt.text),
            Item::Assistant(AssistantItem::Text { text, .. }) => format!("assistant: {text}"),
            Item::Assistant(AssistantItem::ToolCall(call)) => format!("call: {}", call.id),
            Item::ToolResult { outcome, .. } => format!("result: {}", outcome_text(outcome)),
            other => format!("other: {}", other.kind()),
        })
        .collect()
}

fn outcome_text(outcome: &ToolOutcome) -> String {
    match outcome {
        ToolOutcome::Success(Value::String(text)) => text.clone(),
        ToolOutcome::Success(value) => value.to_string(),
        ToolOutcome::Error(error) => error.clone(),
    }
}

async fn run_turn(
    provider: &mut ScriptedProvider,
    history: &mut Vec<Item>,
    text: &str,
    window: Option<u64>,
) -> (Result<(), RunError>, Vec<AgentEvent>) {
    let settings = settings();
    let mut events = Vec::new();
    let result = Run::new(provider, &mut NoTools, &settings)
        .context_window(window)
        .turn(history, Some(prompt(text)), |event| events.push(event))
        .await;
    (result, events)
}

fn reply(text: &str) -> Script {
    Reply::new().text("m", text, 16).done()
}

#[test]
fn a_transcript_with_no_marker_sends_what_is_replayable() {
    let history = [tool_heavy_turn(), vec![Item::Notice("note".into())]].concat();
    let view = request_view(&history, "c");
    assert!(view.iter().all(|item| matches!(item, Cow::Borrowed(_))));
    let sent: Vec<&Item> = view.iter().map(AsRef::as_ref).collect();
    assert!(sent == replayable(&history, "c"));
}

#[tokio::test]
async fn old_tool_output_is_trimmed_first_and_the_store_keeps_it() {
    let mut history = tool_heavy_turn();
    let mut provider = ScriptedProvider::new("c", [reply("Priced the aprons.")]);
    let (result, events) = run_turn(
        &mut provider,
        &mut history,
        "Then price the aprons.",
        Some(WINDOW),
    )
    .await;

    assert!(result.is_ok());
    assert_eq!(
        provider.requests().len(),
        1,
        "no summary request was needed"
    );
    assert!(!events.iter().any(|e| matches!(e, AgentEvent::Compacting)));
    let sent = texts(&provider.requests()[0]);
    assert_eq!(sent[1], "call: c1");
    assert!(
        sent[2].starts_with("result: [Output left out to save context"),
        "{}",
        sent[2]
    );
    assert_eq!(sent[4], "user: Then price the aprons.");
    // The marker sits between the turns' items in the store; the full output is still there.
    assert!(matches!(
        &history[5],
        Item::Compaction(Compaction {
            through: 4,
            summary: None
        })
    ));
    assert_eq!(js(&history[2..3]), js(&tool_heavy_turn()[2..3]));
}

#[tokio::test]
async fn a_long_conversation_is_summarized_by_the_session_model_and_sent_as_the_summary() {
    let mut history = talk_heavy_turn();
    let summary = "Maya asked for the returns FAQ; it says returns are free for thirty days.";
    let mut provider =
        ScriptedProvider::new("c", [reply(summary), reply("Added the gift-card answer.")]);
    let (result, events) = run_turn(
        &mut provider,
        &mut history,
        "Add a gift-card question.",
        Some(WINDOW),
    )
    .await;

    assert!(result.is_ok());
    let requests = provider.requests();
    assert_eq!(requests.len(), 2);
    // The summary request: the items before the cut, then the ask. No tools, and never streamed.
    let asked = texts(&requests[0]);
    assert_eq!(asked[0], "user: Draft the returns FAQ for the shop.");
    assert_eq!(asked.last().unwrap(), &format!("user: {SUMMARY_REQUEST}"));
    assert!(!asked.iter().any(|text| text.contains("gift-card")));
    // The next request sends the summary, then the turn kept verbatim.
    assert_eq!(
        texts(&requests[1]),
        [
            format!("user: {SUMMARY_PREFIX}{summary}"),
            "user: Add a gift-card question.".to_owned()
        ]
    );
    let position = |pred: &dyn Fn(&AgentEvent) -> bool| events.iter().position(pred).unwrap();
    let compacting = position(&|e| matches!(e, AgentEvent::Compacting));
    let marked = position(
        &|e| matches!(e, AgentEvent::ItemCompleted { item: Item::Compaction(c), .. } if c.summary.as_deref() == Some(summary)),
    );
    assert!(compacting < marked);
    assert!(
        !events
            .iter()
            .any(|e| matches!(e, AgentEvent::TextDelta { text, .. } if text.contains("Maya")))
    );
    // Every original item is still in the history, in place.
    assert_eq!(js(&history[..2]), js(&talk_heavy_turn()));
    assert!(matches!(
        &history[3],
        Item::Compaction(Compaction { through: 2, .. })
    ));
}

#[tokio::test]
async fn messages_with_attachments_are_kept_verbatim_under_a_summary() {
    let pinned = Item::User(Prompt {
        text: "Use this photo of the linen napkins.".into(),
        attachments: vec![Attachment {
            media_type: "image/png".into(),
            data: vec![1, 2, 3],
        }],
    });
    let mut history = [vec![pinned.clone(), answer("Noted.")], talk_heavy_turn()].concat();
    let mut provider = ScriptedProvider::new("c", [reply("Summary."), reply("Done.")]);
    let (result, _) = run_turn(
        &mut provider,
        &mut history,
        "Write the napkin card.",
        Some(WINDOW),
    )
    .await;

    assert!(result.is_ok());
    let sent = &provider.requests()[1];
    assert!(matches!(&sent[0], Item::User(p) if p.text.starts_with(SUMMARY_PREFIX)));
    assert_eq!(js(&sent[1..2]), js([&pinned]));
    assert_eq!(texts(sent)[2], "user: Write the napkin card.");
}

#[tokio::test]
async fn after_compacting_each_request_starts_with_the_same_items() {
    let mut history = talk_heavy_turn();
    let tools = ToolSet::new().with(
        ToolDefinition {
            name: "board.read".into(),
            description: "Read a board".into(),
            input_schema: json!({"type": "object"}),
        },
        |_| Box::pin(async { ToolOutcome::Success(json!({"cards": 40})) }),
    );
    let mut tools = tools;
    let mut provider = ScriptedProvider::new(
        "c",
        [
            reply("Summary of the FAQ work."),
            Reply::new().tool_call("c9", "board.read", json!({})).done(),
            reply("Forty cards."),
        ],
    );
    let settings = settings();
    let result = Run::new(&mut provider, &mut tools, &settings)
        .context_window(Some(WINDOW))
        .turn(&mut history, Some(prompt("Count the cards.")), |_| {})
        .await;

    assert!(result.is_ok());
    let requests = provider.requests();
    assert_eq!(
        requests.len(),
        3,
        "one summary, then two requests of the turn"
    );
    assert_eq!(js(&requests[2][..requests[1].len()]), js(&requests[1]));
}

#[tokio::test]
async fn usage_reported_by_the_model_triggers_compaction_even_when_items_look_small() {
    let mut history = vec![user("Hi"), answer("Hello.")];
    let mut provider = ScriptedProvider::new(
        "c",
        [
            Reply::new()
                .tool_call("c1", "missing.tool", json!({}))
                .usage(900, 10)
                .done(),
            reply("A short summary."),
            reply("Done."),
        ],
    );
    let (result, events) =
        run_turn(&mut provider, &mut history, "Read the board.", Some(WINDOW)).await;
    assert!(result.is_ok());
    assert!(events.iter().any(|e| matches!(e, AgentEvent::Compacting)));
    assert_eq!(
        texts(&provider.requests()[1]).last().unwrap(),
        &format!("user: {SUMMARY_REQUEST}")
    );
}

#[tokio::test]
async fn without_a_window_nothing_is_compacted() {
    let mut history = [talk_heavy_turn(), tool_heavy_turn()].concat();
    let mut provider = ScriptedProvider::new("c", [reply("Fine.")]);
    let (result, _) = run_turn(&mut provider, &mut history, "Go on.", None).await;
    assert!(result.is_ok());
    assert!(
        !history
            .iter()
            .any(|item| matches!(item, Item::Compaction(_)))
    );
    assert_eq!(provider.requests()[0].len(), 7);
}

#[tokio::test]
async fn a_failed_summary_says_so_and_drops_nothing() {
    let mut history = talk_heavy_turn();
    let before = history.clone();
    let failed = Reply::new().fail(ProviderError::new("The model stopped responding."));
    let mut provider = ScriptedProvider::new("c", [failed]);
    let (result, events) = run_turn(
        &mut provider,
        &mut history,
        "Add a gift-card question.",
        Some(WINDOW),
    )
    .await;

    let Err(error) = result else {
        panic!("the run fails")
    };
    assert!(matches!(error, RunError::Compaction(_)));
    assert!(
        error
            .to_string()
            .starts_with("Could not compact the conversation"),
        "{error}"
    );
    assert_eq!(js(&history[..2]), js(&before));
    assert_eq!(history.len(), 3, "only the new message was added");
    assert!(
        !history
            .iter()
            .any(|item| matches!(item, Item::Compaction(_)))
    );
    assert!(matches!(
        events.last(),
        Some(AgentEvent::State(RunState::Failed))
    ));

    // A usage limit while summarizing pauses, like any usage limit.
    let limited = ProviderError {
        kind: ProviderErrorKind::UsageLimit,
        ..ProviderError::new("limit")
    };
    let mut provider = ScriptedProvider::new("c", []).refusing(limited);
    let settings = settings();
    let mut events = Vec::new();
    let result = Run::new(&mut provider, &mut NoTools, &settings)
        .context_window(Some(WINDOW))
        .turn(&mut history, None, |event| events.push(event))
        .await;
    assert!(matches!(result, Err(RunError::Compaction(_))));
    assert!(matches!(
        events.last(),
        Some(AgentEvent::State(RunState::Paused))
    ));
}

#[tokio::test]
async fn a_session_stores_the_marker_and_reloads_the_same_view() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = morgan_core::Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let session = create_session(&mut store, "Returns FAQ", &settings()).unwrap();
    for (index, item) in talk_heavy_turn().iter().enumerate() {
        morgan_agent::session::append_item(&mut store, &session.id, index, item).unwrap();
    }
    let mut provider = ScriptedProvider::new("c", [reply("FAQ summary."), reply("Added.")]);
    let options = RunOptions {
        context_window: Some(WINDOW),
        ..RunOptions::default()
    };
    run_session_turn_with_control(
        &mut store,
        &session.id,
        &mut provider,
        &mut NoTools,
        prompt("Add a gift-card question."),
        options,
        |_| {},
    )
    .await
    .unwrap();

    let stored = load_transcript(&store, &session.id).unwrap();
    assert_eq!(
        stored.len(),
        5,
        "two old items, the prompt, the marker, the answer"
    );
    let reloaded: Vec<Item> = request_view(&stored, "c")
        .into_iter()
        .map(Cow::into_owned)
        .collect();
    let mut sent_last = provider.requests()[1].clone();
    sent_last.push(stored[4].clone());
    assert_eq!(js(&reloaded), js(&sent_last));
}

#[test]
fn the_cut_keeps_recent_turns_and_never_the_first_item() {
    let history = [
        talk_heavy_turn(),
        vec![user("Short."), answer("Yes.")],
        vec![user("Now.")],
    ]
    .concat();
    // The two short turns fit in 30% of the window; the long first turn does not.
    assert_eq!(cut(&history, WINDOW), Some(2));
    // A transcript of one turn has nothing before it to compact.
    assert_eq!(cut(&talk_heavy_turn(), WINDOW), None);
    // When even the current turn is too long, the cut is its start.
    let long_now = [vec![user("Before."), answer("Ok.")], talk_heavy_turn()].concat();
    assert_eq!(cut(&long_now, WINDOW), Some(2));
}

#[test]
fn steps_already_taken_at_a_cut_are_not_taken_again() {
    let mut history = [tool_heavy_turn(), vec![user("Next.")]].concat();
    assert_eq!(
        steps(&history, 4),
        Steps {
            trim: true,
            summarize: true
        }
    );
    history.push(Item::Compaction(Compaction {
        through: 4,
        summary: None,
    }));
    assert_eq!(
        steps(&history, 4),
        Steps {
            trim: false,
            summarize: true
        }
    );
    history.push(Item::Compaction(Compaction {
        through: 4,
        summary: Some("S".into()),
    }));
    assert_eq!(
        steps(&history, 4),
        Steps {
            trim: false,
            summarize: false
        }
    );
}

#[test]
fn the_latest_summary_wins_and_a_new_summary_request_sees_the_old_one() {
    let history = [
        talk_heavy_turn(),
        vec![Item::Compaction(Compaction {
            through: 2,
            summary: Some("First summary.".into()),
        })],
        vec![user("Second turn."), answer("Second answer.")],
        vec![user("Third turn.")],
    ]
    .concat();
    let asked = summary_request(&history, 5, "c");
    assert_eq!(
        texts(&asked),
        [
            format!("user: {SUMMARY_PREFIX}First summary."),
            "user: Second turn.".into(),
            "assistant: Second answer.".into(),
            format!("user: {SUMMARY_REQUEST}"),
        ]
    );
    let later = [
        history.clone(),
        vec![Item::Compaction(Compaction {
            through: 5,
            summary: Some("Second summary.".into()),
        })],
    ]
    .concat();
    let sent: Vec<Item> = request_view(&later, "c")
        .into_iter()
        .map(Cow::into_owned)
        .collect();
    assert_eq!(
        texts(&sent),
        [
            format!("user: {SUMMARY_PREFIX}Second summary."),
            "user: Third turn.".into()
        ]
    );
}

#[test]
fn estimates_count_text_and_a_fixed_cost_per_attachment() {
    assert_eq!(estimate(&user(&"x".repeat(400))), 100);
    let with_photo = Item::User(Prompt {
        text: String::new(),
        attachments: vec![Attachment {
            media_type: "image/png".into(),
            data: vec![0; 4_000_000],
        }],
    });
    assert_eq!(estimate(&with_photo), 1_500);
    assert_eq!(
        estimate(&Item::Compaction(Compaction {
            through: 1,
            summary: None
        })),
        0
    );
}
