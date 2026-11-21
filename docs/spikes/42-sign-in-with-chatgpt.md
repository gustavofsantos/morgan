# Sign in with ChatGPT from Rust

## Question

Can Morgan use the published Sign in with ChatGPT API to complete OAuth, call a local function, and send its result in a stateless Responses request?

## Answer

Yes. Morgan completed the browser OAuth flow, verified the ID token, listed eligible models, received a rotated refresh token, and finished both Responses requests with GPT‑6.2‑Sol.

## Evidence

The live probe ran three round trips against the public OpenAI endpoints on November 21, 2026. [Redacted SSE fixtures](../../crates/morgan-agent/tests/fixtures/siwc/)

- The authorization callback returned an issued client ID, and the exchange granted the ChatGPT plan usage scope. Refresh returned a replacement refresh token. The model catalog used the original access token, and both inference requests used the renewed access token.
- GPT‑6.2‑Sol accepted a namespaced function with `store: false` and `stream: true`. The first stream returned one function call. Morgan appended the output item and its matching `function_call_output` to the original input. The second stream returned assistant text and completed.
- The first request reported 67 input tokens and 18 output tokens. The continuation reported 101 input tokens and 11 output tokens. Both reported zero cache hits, cache writes, and reasoning tokens. The completed event included aggregate usage and per-item and request-field attribution.
- GPT‑6.2‑Sol completed the initial run at its default effort, reported as `medium`, and both comparison runs at explicit `high`. The account catalog listed `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6.1-sol`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna`, `gpt-5.6-sol`, `gpt-5.6-terra`, and `gpt-5.6-luna`. The catalog describes one account. Inference was exercised on GPT‑6.2‑Sol.
- The comparison sent a PNG input and a prompt requesting two calls. Both requests returned two function calls in one stream. Each returned one reasoning item whose `encrypted_content` field was a string. This happened both with and without an explicit `include: ["reasoning.encrypted_content"]`. Each continuation replayed the reasoning item and both function results with `store: false` and completed. Replay with the field removed remains untested.
- Both comparison runs reported reasoning tokens and zero cached tokens and cache writes. The captures retain the usage objects.
- Local tests check PKCE, callback state, the issued client ID, JWKS signature and identity validation, refresh rotation, request history, and stream termination. They also exercise a structured HTTP 429 usage-limit response. The live runs reached completion. The HTTP 429 and the SSE `response.failed`, `response.incomplete`, and `error` examples are synthetic. OpenAI documents the usage-limit code as an HTTP 429. Its live mid-stream behavior remains unverified. [OpenAI errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)

## Reuse in Morgan

Add `morgan-agent = { path = "../morgan-agent" }` to the desktop crate when wiring the connector into the application. Import `morgan_agent::chatgpt::ChatGptOAuth` to prepare and finish sign-in and refresh the in-memory session. Import `morgan_agent::responses::Responses` to list models and get a stream that exposes each event as it arrives. The app supplies browser launch, a stable installation host ID, and the mapping from Morgan’s transcript to Responses input items.

The example imports the same library. It only runs the fixed local probe function. OAuth credentials stay in memory. The host-ID file contains only an opaque UUID. The probe captures event data as replayable SSE and redacts credentials, encrypted reasoning, and account-linked cache or safety identifiers.

## Reproduce

Run from a desktop session with an eligible ChatGPT account. The following command opens the system browser and makes two short requests after consent.

```sh
probe_dir=$(mktemp -d)
MORGAN_SIWC_CAPTURE_DIR="$probe_dir" \
  cargo run --locked -p morgan-agent --example siwc_probe -- "$probe_dir/host-id" gpt-6.2-sol
```

Use `MORGAN_SIWC_EFFORT=high` with `MORGAN_SIWC_COMPARE_REASONING=1` to submit the same image and parallel tool prompt in two round trips, with and without the encrypted reasoning include. The probe also supports the individual switches `MORGAN_SIWC_IMAGE`, `MORGAN_SIWC_PARALLEL`, and `MORGAN_SIWC_OMIT_ENCRYPTED_REASONING`. Use a fresh capture directory for each invocation. Keep the host-ID file across launches on the same host.

[OpenAI registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
