use anyhow::{Context, Result, ensure};
use morgan_agent::{
    chatgpt::ChatGptOAuth,
    responses::{Reasoning, Request, Responses, Terminal},
};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const ENCRYPTED_REASONING: &str = "reasoning.encrypted_content";
const SAMPLE_PNG: &str = concat!(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFk",
    "lEQVR4nGOQajAiCTGMahjVMHw1AABdWMwBAm3euQAAAABJRU5ErkJggg=="
);

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        // Print the safe display message. Error sources can contain environment details.
        eprintln!("{error}");
        std::process::exit(1);
    }
}

async fn run() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let path = args
        .next()
        .context("Usage: siwc_probe HOST_ID_FILE [MODEL]")?;
    let model = args
        .next()
        .map(|arg| arg.into_string().ok().context("Invalid model name"))
        .transpose()?;
    ensure!(
        args.next().is_none(),
        "Usage: siwc_probe HOST_ID_FILE [MODEL]"
    );
    let effort = env::var("MORGAN_SIWC_EFFORT").ok();
    let capture = env::var_os("MORGAN_SIWC_CAPTURE_DIR").map(PathBuf::from);

    let oauth = ChatGptOAuth::new()?;
    let client = Responses::new()?;
    let host_id = load_or_create_host_id(Path::new(&path))?;
    let sign_in = oauth.begin(&host_id, None).await?;
    println!("Opening ChatGPT sign-in for Morgan. The probe uses your ChatGPT plan.");
    open::that_detached(sign_in.authorization_url().as_str())
        .context("Could not open the system browser")?;
    let mut session = oauth.finish(sign_in).await?;
    println!("Verified ID token and granted OAuth scopes.");
    let models = client.list_models(session.access_token()?).await?;
    println!("Account model catalog:");
    for model in models.iter().filter(|model| model.visibility == "list") {
        println!("  {} ({})", model.display_name, model.slug);
    }
    let rotated = oauth.refresh(&mut session).await?;
    println!("Refresh succeeded. Refresh token rotated: {rotated}.");
    let default_model = models
        .iter()
        .find(|model| model.visibility == "list")
        .map(|model| model.slug.as_str());
    let model = model
        .as_deref()
        .or(default_model)
        .context("No visible models")?;
    println!("Selected model {model} with reasoning effort {effort:?}.");

    let probe = Probe {
        client: &client,
        token: session.access_token()?,
        model,
        effort: effort.as_deref(),
        capture: capture.as_deref(),
    };
    if env::var_os("MORGAN_SIWC_COMPARE_REASONING").is_some() {
        let with = probe.round_trip(true, true, true, "with-reasoning-").await;
        let without = probe
            .round_trip(false, true, true, "without-reasoning-")
            .await;
        return with.and(without);
    }
    probe
        .round_trip(
            env::var_os("MORGAN_SIWC_OMIT_ENCRYPTED_REASONING").is_none(),
            env::var_os("MORGAN_SIWC_PARALLEL").is_some(),
            env::var_os("MORGAN_SIWC_IMAGE").is_some(),
            "",
        )
        .await
}

struct Probe<'a> {
    client: &'a Responses,
    token: &'a str,
    model: &'a str,
    effort: Option<&'a str>,
    capture: Option<&'a Path>,
}

impl Probe<'_> {
    async fn round_trip(
        &self,
        encrypted: bool,
        parallel: bool,
        image: bool,
        label: &str,
    ) -> Result<()> {
        let prompt = if parallel {
            "Compute 7^53 modulo 257 and 11^41 modulo 257. Submit both computed values to probe.report_number in two parallel calls, then report the returned values."
        } else {
            "Call probe.report_number with the number 7. Then report the returned value."
        };
        let mut content = vec![json!({"type": "input_text", "text": prompt})];
        if image {
            content.push(json!({"type": "input_image", "image_url": SAMPLE_PNG, "detail": "low"}));
        }
        let mut history = vec![json!({"role": "user", "content": content})];
        let tools = [json!({
            "type": "namespace",
            "name": "probe",
            "description": "Local Morgan connector probe",
            "tools": [{
                "type": "function",
                "name": "report_number",
                "description": "Return the supplied number",
                "strict": true,
                "parameters": {
                    "type": "object",
                    "properties": {"number": {"type": "integer"}},
                    "required": ["number"],
                    "additionalProperties": false
                }
            }]
        })];
        let include: &[_] = if encrypted {
            &[ENCRYPTED_REASONING]
        } else {
            &[]
        };
        let initial = Request {
            model: self.model,
            input: &history,
            tools: &tools,
            tool_choice: Some(if parallel { "auto" } else { "required" }),
            reasoning: self.effort.map(|effort| Reasoning { effort }),
            include,
        };
        let completed = run_stream(
            self.client,
            self.token,
            initial,
            self.capture,
            &format!("{label}tool-call"),
        )
        .await?;
        let output = completed["output"]
            .as_array()
            .context("Missing response output")?;
        let mut results = Vec::new();
        for item in output.iter().filter(|item| item["type"] == "function_call") {
            ensure!(
                item["name"] == "report_number" && item["namespace"] == "probe",
                "Unexpected probe function"
            );
            let call_id = item["call_id"].as_str().context("Missing tool call ID")?;
            let arguments: Value = serde_json::from_str(
                item["arguments"]
                    .as_str()
                    .context("Missing tool arguments")?,
            )
            .context("Invalid tool arguments")?;
            let number = arguments["number"]
                .as_i64()
                .context("Expected an integer tool argument")?;
            results.push(json!({
                "type": "function_call_output",
                "call_id": call_id,
                "output": json!({"reported": number}).to_string()
            }));
        }
        ensure!(
            !results.is_empty(),
            "The first response contained no function call"
        );
        println!("Tool calls in a single response: {}", results.len());
        let reasoning = output
            .iter()
            .filter(|item| item["type"] == "reasoning")
            .collect::<Vec<_>>();
        println!(
            "Reasoning items: {}. Encrypted items: {}.",
            reasoning.len(),
            reasoning
                .iter()
                .filter(|item| item["encrypted_content"].is_string())
                .count()
        );
        history.extend(output.iter().cloned());
        history.extend(results);

        let continuation = Request {
            model: self.model,
            input: &history,
            tools: &tools,
            tool_choice: Some("none"),
            reasoning: self.effort.map(|effort| Reasoning { effort }),
            include,
        };
        let completed = run_stream(
            self.client,
            self.token,
            continuation,
            self.capture,
            &format!("{label}continuation"),
        )
        .await?;
        ensure!(
            completed["output"]
                .as_array()
                .is_some_and(|items| items.iter().any(|item| {
                    item["content"].as_array().is_some_and(|content| {
                        content.iter().any(|part| {
                            part["type"] == "output_text"
                                && part["text"].as_str().is_some_and(|text| !text.is_empty())
                        })
                    })
                })),
            "The stateless continuation returned no text"
        );
        Ok(())
    }
}

fn load_or_create_host_id(path: &Path) -> Result<String> {
    match fs::read_to_string(path) {
        Ok(existing) => {
            let id = existing.trim();
            let uuid = id
                .strip_prefix("urn:uuid:")
                .and_then(|value| Uuid::parse_str(value).ok());
            ensure!(
                uuid.is_some_and(|uuid| uuid.get_version_num() == 4),
                "Invalid host ID file"
            );
            return Ok(id.to_owned());
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    let id = format!("urn:uuid:{}", Uuid::new_v4());
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    writeln!(temporary, "{id}")?;
    temporary.persist_noclobber(path)?;
    Ok(id)
}

async fn run_stream(
    client: &Responses,
    token: &str,
    request: Request<'_>,
    capture: Option<&Path>,
    label: &str,
) -> Result<Value> {
    let mut capture = capture.map(tempfile::NamedTempFile::new_in).transpose()?;
    let opening = client.stream(token, request).await;
    if let Err(morgan_agent::Error::Http {
        status,
        code,
        request_id,
    }) = &opening
    {
        eprintln!("{label} HTTP failure ({status}), code {code:?}, request ID {request_id:?}.");
    }
    let mut stream = opening?;
    let mut terminal = None;
    while let Some(event) = stream.next_event().await? {
        let kind = event.terminal();
        let mut data = Value::Object(event.fields);
        if let Some(file) = capture.as_mut() {
            let mut fixture = data.clone();
            redact(&mut fixture, token);
            fixture["type"] = json!(event.kind);
            writeln!(file, "data: {fixture}\n")?;
        }
        if let Some(kind) = kind {
            println!("{label} ended with {kind:?}.");
            if kind != Terminal::Completed {
                let code = data
                    .pointer("/response/error/code")
                    .or_else(|| data.get("code"));
                let reason = data.pointer("/response/incomplete_details/reason");
                println!("Error code {code:?}. Incomplete reason {reason:?}.");
            }
            terminal = Some((kind, data["response"].take()));
        }
    }
    if let Some(file) = capture {
        let path = file
            .path()
            .parent()
            .context("Missing capture directory")?
            .join(format!("{label}.sse"));
        file.persist_noclobber(path)?;
    }
    let (kind, response) = terminal.context("Missing terminal Responses event")?;
    ensure!(kind == Terminal::Completed, "{label} did not complete");
    let usage = &response["usage"];
    println!(
        "{label} tokens: input {}, cached {}, cache write {}, output {}, reasoning {}.",
        usage["input_tokens"],
        usage["input_tokens_details"]["cached_tokens"],
        usage["input_tokens_details"]["cache_write_tokens"],
        usage["output_tokens"],
        usage["output_tokens_details"]["reasoning_tokens"]
    );
    Ok(response)
}

fn redact(value: &mut Value, token: &str) {
    match value {
        Value::Object(fields) => {
            for (key, value) in fields.iter_mut() {
                match key.as_str() {
                    "access_token" | "refresh_token" | "id_token" | "id_token_hint"
                    | "authorization" | "encrypted_content" | "prompt_cache_key"
                    | "safety_identifier" => *value = json!("[redacted]"),
                    _ => redact(value, token),
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|item| redact(item, token)),
        Value::String(text) if text.contains(token) => *text = text.replace(token, "[redacted]"),
        _ => {}
    }
}
