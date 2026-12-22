//! `morgan send`, `morgan mailboxes`, `morgan threads` and `morgan thread`: the mailbox tools of
//! MCP (`mailbox_send`, `mailboxes_list`, `mailbox_threads`, `read`) for a program.

use serde_json::{Map, Value, json};

use crate::Env;
use crate::args::Args;
use crate::call::{Failure, Session};

/// Who `morgan send` writes as when `--from` is missing.
pub const DEFAULT_FROM: &str = "support-factory";

const SEND_FLAGS: [&str; 7] = [
    "key",
    "thread",
    "subject",
    "body",
    "body-file",
    "once",
    "from",
];

pub(crate) async fn send(args: &Args, env: &mut Env) -> Result<Value, Failure> {
    let mailbox = args
        .word(0)
        .ok_or_else(|| usage("name the mailbox: morgan send sup-triage …"))?;
    refuse_unknown(args, &SEND_FLAGS)?;
    if args.has("key") && args.has("thread") {
        return Err(usage("pass --key or --thread, not both"));
    }
    let body = body(args, env)?;
    let mut arguments = Map::new();
    arguments.insert("mailbox".into(), json!(mailbox));
    arguments.insert("body".into(), json!(body));
    for name in ["key", "thread", "subject", "once"] {
        if let Some(value) = args.value(name) {
            arguments.insert(name.into(), json!(value));
        }
    }
    let from = args.value("from").unwrap_or(DEFAULT_FROM);
    let mut session = Session::open(&env.daemon, from).await?;
    match session.tool("mailbox_send", Value::Object(arguments)).await {
        Err(failure) if failure.code == "not_found" && failure.message.starts_with("Mailbox") => {
            Err(suggest(&mut session, mailbox, failure).await)
        }
        other => other,
    }
}

fn body(args: &Args, env: &mut Env) -> Result<String, Failure> {
    match (args.value("body"), args.value("body-file")) {
        (Some(_), Some(_)) => Err(usage("pass --body or --body-file, not both")),
        (Some(body), None) => Ok(body.to_owned()),
        (None, Some("-")) => Ok(std::mem::take(&mut env.stdin)),
        (None, Some(file)) => std::fs::read_to_string(file)
            .map_err(|error| usage(&format!("could not read {file}: {error}"))),
        (None, None) => Err(usage("the body is missing: --body or --body-file")),
    }
}

/// The failure for a missing mailbox, with the one whose name is closest when there is one.
async fn suggest(session: &mut Session, wanted: &str, failure: Failure) -> Failure {
    let wanted = wanted.trim_start_matches('#');
    let Ok(listed) = session.tool("mailboxes_list", json!({})).await else {
        return failure;
    };
    let names = listed["mailboxes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|mailbox| mailbox["mailbox"].as_str());
    let closest = names
        .map(|name| (distance(wanted, name.trim_start_matches('#')), name))
        .filter(|(far, _)| *far <= 2)
        .min_by_key(|(far, _)| *far);
    match closest {
        Some((_, name)) => Failure::new(
            "not_found",
            format!("No mailbox #{wanted}. Did you mean {name}?"),
        ),
        None => Failure::new("not_found", format!("No mailbox #{wanted}.")),
    }
}

/// How many letters to add, remove or change to turn `a` into `b`.
pub fn distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, left) in a.chars().enumerate() {
        let mut previous = row[0];
        row[0] = i + 1;
        for (j, right) in b.iter().enumerate() {
            let replaced = previous + usize::from(left != *right);
            previous = row[j + 1];
            row[j + 1] = replaced.min(row[j] + 1).min(previous + 1);
        }
    }
    row[b.len()]
}

pub(crate) async fn mailboxes(args: &Args, env: &Env) -> Result<Value, Failure> {
    refuse_unknown(args, &["from"])?;
    let mut session = open(args, env).await?;
    session.tool("mailboxes_list", json!({})).await
}

pub(crate) async fn threads(args: &Args, env: &Env) -> Result<Value, Failure> {
    let mailbox = args
        .word(0)
        .ok_or_else(|| usage("name the mailbox: morgan threads sup-triage"))?;
    refuse_unknown(args, &["needs-you", "key", "from"])?;
    let mut arguments = json!({"mailbox": mailbox, "needs_you": args.has("needs-you")});
    if let Some(key) = args.value("key") {
        arguments["key"] = json!(key);
    }
    let mut session = open(args, env).await?;
    let threads = session.tool("mailbox_threads", arguments).await?;
    Ok(json!({"threads": threads}))
}

/// A thread by its address, or by its key in a mailbox.
pub(crate) async fn thread(args: &Args, env: &Env) -> Result<Value, Failure> {
    refuse_unknown(args, &["key", "mailbox", "from"])?;
    let mut session = open(args, env).await?;
    let address = match (args.word(0), args.value("key"), args.value("mailbox")) {
        (Some(address), None, _) => address.to_owned(),
        (None, Some(key), Some(mailbox)) => {
            let found = session
                .tool("mailbox_threads", json!({"mailbox": mailbox, "key": key}))
                .await?;
            found[0]["thread"]["address"]
                .as_str()
                .ok_or_else(|| {
                    Failure::new(
                        "not_found",
                        format!("No thread with key {key} in {mailbox}."),
                    )
                })?
                .to_owned()
        }
        _ => {
            return Err(usage(
                "name the thread: morgan thread morgan://thread/<id>, or --key and --mailbox",
            ));
        }
    };
    session.tool("read", json!({"uri": address})).await
}

pub(crate) async fn open(args: &Args, env: &Env) -> Result<Session, Failure> {
    Session::open(&env.daemon, args.value("from").unwrap_or(crate::CLI_FROM)).await
}

pub(crate) fn refuse_unknown(args: &Args, known: &[&str]) -> Result<(), Failure> {
    match args.unknown(known) {
        Some(flag) => Err(usage(&format!("unknown option: {flag}"))),
        None => Ok(()),
    }
}

pub(crate) fn usage(message: &str) -> Failure {
    Failure::new("usage", message)
}
