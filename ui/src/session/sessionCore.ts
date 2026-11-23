// The only module that talks to the core for session data: creating a session, reading its
// summary and run state, and listening to its run events. Mirrors `crates/morgan-agent/src/events.rs`
// (the event JSON is pinned by `tests/run_hub.rs`): keep the two in sync.
import { invokeCore, subscribeCore, type Unsubscribe } from '../transport'

/** The run state the core stores for a session. */
/** `paused`: the run reached its budget or a plan usage limit; queued messages wait for Continue or a new message. */
export type SessionState = 'idle' | 'running' | 'completed' | 'failed' | 'stopped' | 'interrupted' | 'paused'
export type SessionSummary = { id: string; title: string; state: SessionState }

export const createSession = (title: string) => invokeCore<SessionSummary>('create_session', { title })
/** The named sessions that exist; unknown ids are left out. */
export const sessionSummaries = (ids: string[]) => invokeCore<SessionSummary[]>('session_summaries', { ids })
/** Starts a run of the session, or queues the message behind the run in flight. */
export const sendSessionMessage = (sessionId: string, text: string) => invokeCore<null>('send_session_message', { sessionId, text })
/** Runs the session again on its stored transcript with no new message: Retry after a failed run, Continue after a paused one. */
export const retrySession = (sessionId: string) => invokeCore<null>('retry_session', { sessionId })
/** Stops the run in flight; what is queued behind it is cancelled. */
export const stopSession = (sessionId: string) => invokeCore<null>('stop_session', { sessionId })

// Transcript items, as the core serializes them (externally tagged).
/** `data` is base64 (number arrays from earlier builds are converted when the core reads them). */
export type Attachment = { media_type: string; data: string }
export type Prompt = { text: string; attachments: Attachment[] }
export type AssistantItem =
  /** `cut_off` is present (true) when the run stopped or its stream failed mid-text. */
  | { Text: { text: string; item_id: string; cut_off?: boolean } }
  | { Reasoning: { summary: string | null; replay: null } }
  | { ToolCall: { id: string; name: string; arguments: unknown } }
export type ToolOutcome = { Success: unknown } | { Error: string }
export type TranscriptItem =
  | { User: Prompt }
  | { Assistant: AssistantItem }
  | { ToolResult: { call_id: string; outcome: ToolOutcome } }
  | { Notice: string }
  /**
   * Where requests start sending less: the items before `through` go to the model as `summary`, or
   * (with no summary) with large tool output left out. The items themselves stay as they were.
   */
  | { Compaction: { through: number; summary: string | null } }

/**
 * `kind` of an `error` event, so the UI can offer the right way out: what the provider told us, or
 * `budget` when the run reached its own request or token budget.
 */
export type ErrorKind = 'signed_out' | 'plan_disabled' | 'usage_limit' | 'retryable' | 'unsupported_capability' | 'not_eligible' | 'stream_failed' | 'stream_incomplete' | 'stream_interrupted' | 'other' | 'budget'

export type Usage = { input_tokens: number; output_tokens: number; cached_input_tokens: number | null; reasoning_tokens: number | null }
/** A session's token totals over all its runs; `cached_input_tokens` is part of `input_tokens`. */
export type SessionUsage = { input_tokens: number; output_tokens: number; cached_input_tokens: number; reasoning_tokens: number; requests: number }
export type PartialText = { item_id: string; text: string }

/** One message on a session's event stream. The first one is always a `snapshot`. */
export type SessionEvent =
  | { type: 'snapshot'; state: SessionState; items: TranscriptItem[]; partial: PartialText[]; queued: Prompt[]; usage?: SessionUsage }
  | { type: 'state'; state: SessionState }
  | { type: 'text_delta'; item_id: string; text: string }
  | { type: 'item_completed'; index: number; item: TranscriptItem }
  | { type: 'tool_started'; call_id: string }
  | { type: 'tool_finished'; call_id: string; succeeded: boolean }
  | { type: 'usage'; usage: Usage }
  | { type: 'session_usage'; usage: SessionUsage }
  /** The model could not be reached; the run asks again after `delay_ms` (attempt `attempt` of `attempts`). */
  | { type: 'retrying'; attempt: number; attempts: number; delay_ms: number }
  /** The run is summarizing older items before its next request; a compaction item or an error follows. */
  | { type: 'compacting' }
  | { type: 'follow_up_queued'; prompt: Prompt }
  | { type: 'follow_up_started' }
  | { type: 'follow_up_cancelled'; prompt: Prompt }
  | { type: 'error'; message: string; kind: ErrorKind | null }

/** How a stream is opened. Injected in tests. */
export type SessionSubscribe = (sessionId: string, onEvent: (event: SessionEvent) => void, onClose: (error?: unknown) => void) => Unsubscribe

/** Replays the stored session, then follows the live run. Events arrive in order. */
export const subscribeSession: SessionSubscribe = (sessionId, onEvent, onClose) =>
  subscribeCore('subscribe_session', { sessionId }, (message) => onEvent(message as SessionEvent), onClose)
