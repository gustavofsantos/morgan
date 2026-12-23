//! `mi issue wait`: reads the issue until the owner has said something new.

use std::io::{self, Write as _};
use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_client::Client;
use morgan_issues_model::{Actor, Command, CommentId, IssueKey, IssueView, Read, Reply};

use crate::render::render;
use crate::run::Answer;
use crate::timeout::Timeout;

const BETWEEN_LOOKS: Duration = Duration::from_millis(500);
/// The exit status of a wait that ran out of time, apart from a refusal.
const TIMED_OUT: u8 = 2;

#[derive(Clone, Copy)]
pub(crate) struct Waiting {
    pub key: IssueKey,
    pub after: Option<CommentId>,
    pub timeout: Option<Timeout>,
}

pub(crate) fn wait(dir: &Path, waiting: Waiting, json: bool) -> Result<Answer, String> {
    let Waiting {
        key,
        after,
        timeout,
    } = waiting;
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let until = timeout.and_then(|Timeout(time)| Instant::now().checked_add(time));
    let mut after = after;
    let mut client = None;
    // Said on stderr, so that stdout holds only the reply. Nothing is left to try when it is gone.
    drop(writeln!(
        io::stderr().lock(),
        "Waiting for a reply on {key}…"
    ));
    loop {
        let reply = look(&mut client, dir, &program, key)?;
        let Reply::Issue(view) = reply else {
            return Ok(Answer {
                text: render(&reply),
                status: 1,
            });
        };
        // Without `--after`, only what is said from now on counts.
        let seen = *after.get_or_insert_with(|| last_comment(&view));
        if let Some(answer) = reply_after(&view, seen, json) {
            return Ok(Answer::done(answer));
        }
        if until.is_some_and(|until| Instant::now() >= until) {
            return Ok(Answer {
                text: "✗ No reply yet\n  Run the same command again to keep waiting.".to_owned(),
                status: TIMED_OUT,
            });
        }
        thread::sleep(BETWEEN_LOOKS);
    }
}

/// Reads the issue, connecting again when the daemon was replaced meanwhile.
fn look(
    client: &mut Option<Client>,
    dir: &Path,
    program: &Path,
    key: IssueKey,
) -> Result<Reply, String> {
    let read = Command::Read(Read::Issue(key));
    if let Some(open) = client
        && let Ok(reply) = open.send(read.clone())
    {
        return Ok(reply);
    }
    let mut open = Client::connect(dir, program).map_err(|error| error.to_string())?;
    let reply = open.send(read).map_err(|error| error.to_string())?;
    *client = Some(open);
    Ok(reply)
}

fn last_comment(view: &IssueView) -> CommentId {
    let ids = view.comments.iter().filter_map(|entry| entry.comment);
    ids.max().unwrap_or_default()
}

/// The first thing the owner said after `seen`.
fn reply_after(view: &IssueView, seen: CommentId, json: bool) -> Option<String> {
    let (id, said) = view
        .comments
        .iter()
        .filter(|entry| entry.author == Actor::Owner)
        .filter_map(|entry| Some((entry.comment?, entry)))
        .find(|(id, _)| *id > seen)?;
    Some(if json {
        serde_json::json!({ "comment": id.to_string(), "text": said.text, "column": view.column })
            .to_string()
    } else {
        format!(
            "✓ You have a reply\ncomment: {id}\ntext: {}\ncolumn: {}",
            said.text, view.column
        )
    })
}
