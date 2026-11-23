//! Map the Responses transport to the agent's provider-neutral contract.

use super::{Event, Reasoning, Request, ResponseStream, Responses, Terminal};
use crate::{
    Error,
    agent::{
        AssistantItem, Item, Model, ModelCapabilities, Provider, ProviderError,
        ProviderErrorKind as Kind, ProviderEvent, ProviderFailure, ProviderRequest, ProviderStream,
        Reasoning as AgentReasoning, ReasoningReplay, ToolCall, ToolDefinition, ToolOutcome, Usage,
    },
    chatgpt::{ChatGptConnection, ConnectionError},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::{StreamExt, TryStreamExt, future::BoxFuture, stream};
use serde_json::{Value, json};

pub const CHATGPT_USAGE_URL: &str = "https://chatgpt.com/settings/usage";

pub struct OpenAiResponses<'a> {
    connection: ChatGptConnection<'a>,
    id: String,
    wire: Responses,
}

impl<'a> OpenAiResponses<'a> {
    pub fn new(connection: ChatGptConnection<'a>) -> Result<Self, Error> {
        Ok(Self {
            id: format!(
                "openai-responses:{}",
                serde_json::to_string(connection.key()).expect("credential key")
            ),
            wire: Responses::new()?,
            connection,
        })
    }

    pub async fn models(&self) -> Result<Vec<Model>, ProviderError> {
        let wire = &self.wire;
        let models = self
            .connection
            .request(move |token| Box::pin(async move { wire.list_models(&token).await }))
            .await
            .map_err(connection_error)?;
        Ok(models
            .into_iter()
            .filter(|model| model.visibility == "list")
            .map(neutral_model)
            .collect())
    }
}

impl Provider for OpenAiResponses<'_> {
    fn connection_id(&self) -> &str {
        &self.id
    }

    fn stream<'a>(
        &'a mut self,
        request: ProviderRequest<'a>,
    ) -> BoxFuture<'a, Result<ProviderStream, ProviderError>> {
        Box::pin(async move {
            let input = history(request.history, &self.id)?;
            let tools = namespaces(request.tools)?;
            let wire = &self.wire;
            let send = Request {
                model: &request.settings.model,
                instructions: request.settings.instructions.as_deref(),
                input: &input,
                tools: &tools,
                tool_choice: None,
                reasoning: request
                    .settings
                    .reasoning_effort
                    .as_deref()
                    .map(|effort| Reasoning { effort }),
                include: &["reasoning.encrypted_content"],
            };
            let response = self
                .connection
                .request(move |token| {
                    Box::pin(async move {
                        // All fields are references, so rebuilding the request also works for one HTTP 401 retry.
                        wire.stream(&token, send).await
                    })
                })
                .await
                .map_err(connection_error)?;
            Ok(normalize(response, self.id.clone()))
        })
    }
}

fn tool_parts(name: &str) -> Result<(&str, &str), ProviderError> {
    let (namespace, function) = name.split_once('.').unwrap_or(("morgan", name));
    let valid = |part: &str| {
        !part.is_empty()
            && part.len() <= 64
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    };
    if valid(namespace) && valid(function) && !name.starts_with("morgan.") {
        Ok((namespace, function))
    } else {
        Err(ProviderError::new(
            "The selected tool name cannot be used with OpenAI Responses.",
        ))
    }
}

fn namespaces(definitions: &[ToolDefinition]) -> Result<Vec<Value>, ProviderError> {
    let mut groups: Vec<(&str, Vec<Value>)> = Vec::new();
    for definition in definitions {
        let (namespace, name) = tool_parts(&definition.name)?;
        let function = json!({
            "type":"function", "name":name, "description":definition.description,
            "parameters":definition.input_schema, "strict":false,
        });
        if let Some((_, tools)) = groups.iter_mut().find(|(group, _)| *group == namespace) {
            if tools.iter().any(|tool| tool["name"] == name) {
                return Err(ProviderError::new(
                    "Two Morgan tools use the same Responses name.",
                ));
            }
            tools.push(function);
        } else {
            groups.push((namespace, vec![function]));
        }
    }
    Ok(groups.into_iter().map(|(name, tools)| json!({
        "type":"namespace", "name":name, "description":format!("Morgan {name} tools"), "tools":tools
    })).collect())
}

fn history(items: &[&Item], connection_id: &str) -> Result<Vec<Value>, ProviderError> {
    let mut input = Vec::new();
    for item in items {
        let value = match item {
            Item::User(prompt) => {
                let mut content = vec![json!({"type":"input_text","text":prompt.text})];
                for attachment in &prompt.attachments {
                    if !attachment.media_type.starts_with("image/") {
                        return Err(with_kind(
                            Kind::UnsupportedCapability,
                            "This attachment needs an image media type.",
                        ));
                    }
                    let url = format!(
                        "data:{};base64,{}",
                        attachment.media_type,
                        STANDARD.encode(&attachment.data)
                    );
                    content.push(json!({"type":"input_image","image_url":url,"detail":"auto"}));
                }
                json!({"role":"user","content":content})
            }
            Item::Assistant(AssistantItem::Text { text, .. }) => {
                json!({"role":"assistant","content":text})
            }
            Item::Assistant(AssistantItem::Reasoning(reasoning)) => {
                let Some(replay) = reasoning
                    .replay
                    .as_ref()
                    .filter(|replay| replay.connection_id == connection_id)
                else {
                    continue;
                };
                serde_json::from_slice(&replay.bytes)
                    .map_err(|_| ProviderError::new("Saved reasoning could not be replayed."))?
            }
            Item::Assistant(AssistantItem::ToolCall(call)) => {
                let (namespace, name) = tool_parts(&call.name)?;
                json!({"type":"function_call","namespace":namespace,"name":name,"call_id":call.id,"arguments":call.arguments.to_string()})
            }
            Item::ToolResult { call_id, outcome } => {
                let value = match outcome {
                    ToolOutcome::Success(value) => value.to_string(),
                    ToolOutcome::Error(message) => json!({"error":message}).to_string(),
                };
                json!({"type":"function_call_output","call_id":call_id,"output":value})
            }
            // The request view sends a compaction as its summary, never the marker itself.
            Item::Notice(_) | Item::Compaction(_) => continue,
        };
        input.push(value);
    }
    Ok(input)
}

fn normalize(response: ResponseStream, id: String) -> ProviderStream {
    stream::try_unfold((response, id), |(mut response, id)| async move {
        let event = response.next_event().await.map_err(|_| {
            let mut error = with_kind(
                Kind::StreamInterrupted,
                "The Responses stream ended before completion.",
            );
            error.failure = Some(Box::new(ProviderFailure {
                status: None,
                code: None,
                param: None,
                request_id: response.request_id.clone(),
            }));
            error
        })?;
        let Some(event) = event else {
            return Ok(None);
        };
        let next = event_items(event, &id, response.request_id.clone())?;
        Ok(Some((
            stream::iter(next.into_iter().map(Ok)),
            (response, id),
        )))
    })
    .try_flatten()
    .boxed()
}

fn event_items(
    event: Event,
    id: &str,
    request_id: Option<String>,
) -> Result<Vec<ProviderEvent>, ProviderError> {
    match event.terminal() {
        Some(Terminal::Completed) => {
            let response = &event.fields["response"];
            let output = response["output"].as_array().ok_or_else(invalid_output)?;
            let mut events = Vec::new();
            for item in output {
                if let Some(item) = decode_item(item, id)? {
                    events.push(ProviderEvent::Item(item));
                }
            }
            let usage = &response["usage"];
            if let (Some(input_tokens), Some(output_tokens)) = (
                usage["input_tokens"].as_u64(),
                usage["output_tokens"].as_u64(),
            ) {
                events.push(ProviderEvent::Usage(Usage {
                    input_tokens,
                    output_tokens,
                    cached_input_tokens: usage["input_tokens_details"]["cached_tokens"].as_u64(),
                    reasoning_tokens: usage["output_tokens_details"]["reasoning_tokens"].as_u64(),
                }));
            }
            events.push(ProviderEvent::Completed);
            Ok(events)
        }
        Some(terminal) => {
            let value = Value::Object(event.fields);
            let error = value
                .pointer("/response/error")
                .filter(|error| error.is_object())
                .unwrap_or(&value);
            let failure = ProviderFailure {
                status: None,
                code: string(error, "code"),
                param: string(error, "param"),
                request_id: string(error, "request_id").or(request_id),
            };
            let kind = if terminal == Terminal::Incomplete {
                Kind::StreamIncomplete
            } else {
                Kind::StreamFailed
            };
            Err(classify(failure, kind))
        }
        None if matches!(
            event.kind.as_str(),
            "response.output_text.delta" | "response.refusal.delta"
        ) =>
        {
            let value = Value::Object(event.fields);
            let field = if event.kind == "response.refusal.delta" && value.get("delta").is_none() {
                "refusal"
            } else {
                "delta"
            };
            Ok(vec![ProviderEvent::TextDelta {
                item_id: string(&value, "item_id").ok_or_else(invalid_output)?,
                text: string(&value, field).ok_or_else(invalid_output)?,
            }])
        }
        None => Ok(Vec::new()),
    }
}

fn decode_item(item: &Value, id: &str) -> Result<Option<AssistantItem>, ProviderError> {
    let output = match item["type"].as_str() {
        Some("message") => {
            let parts = item["content"].as_array().ok_or_else(invalid_output)?;
            let text: String = parts
                .iter()
                .filter_map(|part| match part["type"].as_str() {
                    Some("output_text") => part["text"].as_str(),
                    Some("refusal") => part["refusal"].as_str(),
                    _ => None,
                })
                .collect();
            AssistantItem::Text {
                item_id: string(item, "id").ok_or_else(invalid_output)?,
                text,
                cut_off: false,
            }
        }
        Some("reasoning") => {
            let summary = item["summary"]
                .as_array()
                .map(|parts| {
                    parts
                        .iter()
                        .filter_map(|part| part["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .filter(|summary| !summary.is_empty());
            let replay = if item["encrypted_content"]
                .as_str()
                .is_some_and(|text| !text.is_empty())
            {
                Some(ReasoningReplay {
                    connection_id: id.to_owned(),
                    bytes: serde_json::to_vec(item).map_err(|_| invalid_output())?,
                })
            } else {
                None
            };
            AssistantItem::Reasoning(AgentReasoning { summary, replay })
        }
        Some("function_call") => {
            let function = item["name"].as_str().ok_or_else(invalid_output)?;
            let name = match item["namespace"].as_str() {
                Some(namespace) if namespace != "morgan" => format!("{namespace}.{function}"),
                _ => function.to_owned(),
            };
            let arguments =
                serde_json::from_str(item["arguments"].as_str().ok_or_else(invalid_output)?)
                    .map_err(|_| invalid_output())?;
            AssistantItem::ToolCall(ToolCall {
                id: string(item, "call_id").ok_or_else(invalid_output)?,
                name,
                arguments,
            })
        }
        _ => return Ok(None),
    };
    Ok(Some(output))
}

fn string(value: &Value, name: &str) -> Option<String> {
    value[name].as_str().map(str::to_owned)
}

fn invalid_output() -> ProviderError {
    with_kind(
        Kind::StreamFailed,
        "The Responses stream contained invalid output.",
    )
}

fn neutral_model(model: super::Model) -> Model {
    let fields = &model.capabilities;
    let efforts = fields
        .get("supported_reasoning_levels")
        .or_else(|| fields.get("reasoning_efforts"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.as_str().or_else(|| entry["effort"].as_str()))
        .map(str::to_owned)
        .collect();
    let image_input = fields
        .get("input_modalities")
        .and_then(Value::as_array)
        .is_some_and(|modalities| modalities.iter().any(|modality| modality == "image"))
        || fields.get("supports_image_input").and_then(Value::as_bool) == Some(true);
    let tool_calling = fields
        .get("supports_function_calling")
        .or_else(|| fields.get("tool_calling"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Model {
        id: model.slug,
        display_name: model.display_name,
        capabilities: ModelCapabilities {
            context_window: fields.get("context_window").and_then(Value::as_u64),
            reasoning_efforts: efforts,
            image_input,
            tool_calling,
        },
    }
}

fn with_kind(kind: Kind, message: impl Into<String>) -> ProviderError {
    ProviderError {
        kind,
        ..ProviderError::new(message)
    }
}

fn connection_error(error: ConnectionError) -> ProviderError {
    match error {
        ConnectionError::SignedOut => with_kind(Kind::SignedOut, error.to_string()),
        ConnectionError::PlanDisabled => with_kind(Kind::PlanDisabled, error.to_string()),
        ConnectionError::Request(Error::Http {
            status,
            code,
            param,
            request_id,
        })
        | ConnectionError::Refresh(Error::Http {
            status,
            code,
            param,
            request_id,
        }) => classify(
            ProviderFailure {
                status: Some(status.as_u16()),
                code,
                param,
                request_id,
            },
            Kind::Other,
        ),
        ConnectionError::Request(Error::Transport(_))
        | ConnectionError::Refresh(Error::Transport(_)) => {
            with_kind(Kind::Retryable, "Could not reach OpenAI.")
        }
        _ => ProviderError::new(error.to_string()),
    }
}

fn classify(failure: ProviderFailure, fallback: Kind) -> ProviderError {
    let kind = match failure.code.as_deref() {
        Some("subscription_sharing_usage_limit_exceeded") => Kind::UsageLimit,
        Some(
            "subscription_sharing_usage_unavailable" | "subscription_sharing_user_unavailable",
        ) => Kind::Retryable,
        Some("subscription_sharing_unsupported_capability") => Kind::UnsupportedCapability,
        Some("subscription_sharing_user_not_eligible") => Kind::NotEligible,
        _ if failure.status.is_some_and(|status| status >= 500) => Kind::Retryable,
        _ => fallback,
    };
    let message = match kind {
        Kind::UsageLimit => "This ChatGPT plan has reached a usage limit.".into(),
        Kind::Retryable => "OpenAI is temporarily unavailable.".into(),
        Kind::UnsupportedCapability => match failure.param.as_deref() {
            Some(param) => {
                format!("This ChatGPT plan does not support the requested capability ({param}).")
            }
            None => "This ChatGPT plan does not support the requested capability.".into(),
        },
        Kind::NotEligible => {
            "This account is not eligible to use its ChatGPT plan in Morgan.".into()
        }
        Kind::StreamFailed => "The Responses stream failed.".into(),
        Kind::StreamIncomplete => "The Responses stream reported an incomplete response.".into(),
        _ => "OpenAI rejected the request.".into(),
    };
    ProviderError {
        message,
        kind,
        failure: Some(Box::new(failure)),
        usage_url: (kind == Kind::UsageLimit).then(|| CHATGPT_USAGE_URL.to_owned()),
    }
}

#[cfg(all(test, unix))]
#[path = "provider_tests.rs"]
mod tests;
