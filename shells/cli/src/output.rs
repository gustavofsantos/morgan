//! What a command prints and its exit code: one line of JSON with `--json`, words otherwise.
//!
//! Exit codes: 0 done (also a `--once` already sent), 2 wrong use, 3 a mailbox, thread or request
//! that doesn't exist, 4 the daemon didn't answer, 5 a claimed request whose payload lost its hash,
//! 1 anything else.

use serde_json::{Value, json};

use crate::call::Failure;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Printed {
    pub code: u8,
    pub stdout: String,
    pub stderr: String,
}

pub(crate) fn done(command: &str, value: &Value, json: bool) -> Printed {
    let stdout = if json {
        let mut line = json!({"ok": true});
        if let Some(fields) = value.as_object() {
            line.as_object_mut()
                .into_iter()
                .for_each(|ok| ok.extend(fields.clone()));
        }
        format!("{line}\n")
    } else {
        words(command, value)
    };
    Printed {
        code: 0,
        stdout,
        stderr: String::new(),
    }
}

fn words(command: &str, value: &Value) -> String {
    let field = |name: &str| value[name].as_str().unwrap_or_default().to_owned();
    match command {
        "send" if value["duplicate"] == json!(true) => format!(
            "Já estava em {}: {} (mesmo --once)\n",
            field("mailbox"),
            field("message")
        ),
        "send" => {
            let new = if value["created"] == json!(true) {
                " (thread nova)"
            } else {
                ""
            };
            format!(
                "Postado em {}: {}{new}\n",
                field("mailbox"),
                field("thread")
            )
        }
        _ => format!(
            "{}\n",
            serde_json::to_string_pretty(value).unwrap_or_default()
        ),
    }
}

/// What to print for a failure, for callers outside the crate.
pub fn failed_for(failure: &Failure, json: bool) -> Printed {
    failed(failure, json)
}

pub(crate) fn failed(failure: &Failure, json: bool) -> Printed {
    let code = match failure.code.as_str() {
        "usage" | "invalid" => 2,
        "hash_mismatch" => 5,
        "not_found" => 3,
        "unavailable" => 4,
        _ => 1,
    };
    let error = if failure.code == "usage" {
        "invalid"
    } else {
        failure.code.as_str()
    };
    let (stdout, stderr) = if json {
        let line = json!({"ok": false, "error": error, "message": failure.message});
        (format!("{line}\n"), String::new())
    } else {
        (String::new(), format!("morgan: {}\n", failure.message))
    };
    Printed {
        code,
        stdout,
        stderr,
    }
}

/// A hook answers its agent in the agent's own JSON (nothing lets the call through) and never fails,
/// so a broken hook can't stop the agent's run by itself.
pub(crate) fn hook(answer: Result<Value, Failure>) -> Printed {
    let value = answer.unwrap_or_else(|failure| json!({"error": failure.message}));
    let stdout = match value.as_object() {
        Some(fields) if fields.is_empty() => String::new(),
        _ => format!("{value}\n"),
    };
    Printed {
        code: 0,
        stdout,
        stderr: String::new(),
    }
}
