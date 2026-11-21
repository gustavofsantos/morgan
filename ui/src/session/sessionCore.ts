// The only module that talks to the core for session data: creating a session, reading its
// summary and run state, and listening to its run events. Mirrors `crates/morgan-agent/src/events.rs`
// (the event JSON is pinned by `tests/run_hub.rs`): keep the two in sync.
import { invokeCore, subscribeCore, type Unsubscribe } from '../transport'

/** The run state the core stores for a session. */
export type SessionState = 'idle' | 'running' | 'completed' | 'failed' | 'stopped'
export type SessionSummary = { id: string; title: string; state: SessionState }

export const createSession = (title: string) => invokeCore<SessionSummary>('create_session', { title })
/** The named sessions that exist; unknown ids are left out. */
export const sessionSummaries = (ids: string[]) => invokeCore<SessionSummary[]>('session_summaries', { ids })

// Transcript items, as the core serializes them (externally tagged).
export type Attachment = { media_type: string; data: number[] }
export type Prompt = { text: string; attachments: Attachment[] }
export type AssistantItem =
  | { Text: { text: string; item_id: string } }
  | { Reasoning: { summary: string | null; replay: null } }
  | { ToolCall: { id: string; name: string; arguments: unknown } }
export type ToolOutcome = { Success: unknown } | { Error: string }
export type TranscriptItem =
  | { User: Prompt }
  | { Assistant: AssistantItem }
  | { ToolResult: { call_id: string; outcome: ToolOutcome } }
  | { Notice: string }

export type Usage = { input_tokens: number; output_tokens: number; cached_input_tokens: number | null; reasoning_tokens: number | null }
export type PartialText = { item_id: string; text: string }

/** One message on a session's event stream. The first one is always a `snapshot`. */
export type SessionEvent =
  | { type: 'snapshot'; state: SessionState; items: TranscriptItem[]; partial: PartialText[] }
  | { type: 'state'; state: SessionState }
  | { type: 'text_delta'; item_id: string; text: string }
  | { type: 'item_completed'; index: number; item: TranscriptItem }
  | { type: 'tool_started'; call_id: string }
  | { type: 'tool_finished'; call_id: string; succeeded: boolean }
  | { type: 'usage'; usage: Usage }
  | { type: 'follow_up_cancelled'; prompt: Prompt }
  | { type: 'error'; message: string; kind: string | null }

/** How a stream is opened. Injected in tests. */
export type SessionSubscribe = (sessionId: string, onEvent: (event: SessionEvent) => void, onClose: (error?: unknown) => void) => Unsubscribe

/** Replays the stored session, then follows the live run. Events arrive in order. */
export const subscribeSession: SessionSubscribe = (sessionId, onEvent, onClose) =>
  subscribeCore('subscribe_session', { sessionId }, (message) => onEvent(message as SessionEvent), onClose)
