import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, useId, useRef, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ActorRefFrom } from 'xstate'
import { ArrowRightIcon, MinimizeIcon, StopIcon } from '../icons'
import { ConnectionUsageIndicator } from '../settings/ConnectionUsageIndicator'
import { connectionMachine } from '../settings/connectionMachine'
import type { composerMachine } from './composer'
import type { AssistantItem, Prompt, SessionState, TranscriptItem } from './sessionCore'
import type { sessionStreamMachine, SessionView } from './sessionStream'
import { transcriptScrollMachine } from './transcriptScroll'
import './session.css'

const TOOL_LABEL = { running: 'Running', error: 'Failed', done: 'Done', interrupted: 'Interrupted' } as const
const RUN_LABEL: Record<SessionState, string> = { interrupted: 'Interrupted', idle: 'Ready', completed: 'Ready', running: 'Running', stopped: 'Stopped', failed: 'Failed' }

type Props = {
  title: string
  stream: ActorRefFrom<typeof sessionStreamMachine>
  composer: ActorRefFrom<typeof composerMachine>
  /** Collapses the workspace and returns focus to the orb. */
  onCollapse: () => void
  /** Focus lands here when the workspace opens; the orb's button is the way back. */
  orbRef: RefObject<HTMLElement | null>
}

function toolStatus(view: SessionView, callId: string, index: number): 'running' | 'error' | 'done' | 'interrupted' {
  if (view.tools.includes(callId)) return 'running'
  const result = view.items.slice(index + 1).find((item): item is Extract<TranscriptItem, { ToolResult: unknown }> => 'ToolResult' in item && item.ToolResult.call_id === callId)
  if (!result) return view.state === 'running' ? 'running' : 'interrupted'
  return 'Error' in result.ToolResult.outcome ? 'error' : 'done'
}

function Assistant({ item, name }: { item: AssistantItem; name: string }) {
  if ('Text' in item) {
    return (
      <article className="agent-message">
        <header><strong>{name}</strong></header>
        <p>{item.Text.text}</p>
      </article>
    )
  }
  if ('Reasoning' in item) return item.Reasoning.summary ? <p className="agent-reasoning">{item.Reasoning.summary}</p> : null
  return null
}

function Message({ prompt, tag }: { prompt: Prompt; tag?: 'queued' | 'cancelled' }) {
  return (
    <article className="agent-message agent-message-user" data-state={tag}>
      <header>
        <strong>You</strong>
        {tag && <span className="agent-tag" data-tag={tag}>{tag === 'queued' ? 'Queued' : 'Cancelled'}</span>}
      </header>
      <p>{prompt.text}</p>
    </article>
  )
}

/**
 * Keys for a list that only grows at its end, where a position names an entry for good. A queue
 * shrinks at its head, so there the key is the text and how many equal messages came before it.
 */
function keyed<T>(list: readonly T[], kind: 'item' | 'queued' | 'cancelled') {
  const seen = new Map<string, number>()
  return list.map((item, index) => {
    if (kind === 'item') return { key: `${kind}-${index}`, item, index }
    const text = (item as Prompt).text
    const count = seen.get(text) ?? 0
    seen.set(text, count + 1)
    return { key: `${kind}-${count}-${text}`, item, index }
  })
}

function Transcript({ view, name }: { view: SessionView; name: string }) {
  const streaming = Object.entries(view.partial)
  const empty = view.items.length === 0 && streaming.length === 0 && view.queued.length === 0 && view.cancelled.length === 0
  if (empty) {
    return (
      <div className="agent-empty">
        <strong>Ask {name} to work on this board</strong>
        <p>Write a message below. Press Ctrl or Cmd + Enter to send.</p>
      </div>
    )
  }
  return (
    <>
      {keyed(view.items, 'item').map(({ key, item, index }) => {
        if ('User' in item) return <Message key={key} prompt={item.User} />
        if ('Assistant' in item) {
          if ('ToolCall' in item.Assistant) {
            const call = item.Assistant.ToolCall
            const status = toolStatus(view, call.id, index)
            return (
              <div key={key} className="agent-tool">
                <code>{call.name}</code>
                <span data-outcome={status}>{TOOL_LABEL[status]}</span>
              </div>
            )
          }
          return <Assistant key={key} item={item.Assistant} name={name} />
        }
        if ('Notice' in item) return <p key={key} className="agent-notice">{item.Notice}</p>
        return null
      })}
      {streaming.map(([id, text]) => (
        <article key={id} className="agent-message">
          <header><strong>{name}</strong></header>
          <p className="agent-streaming">{text}</p>
        </article>
      ))}
      {keyed(view.queued, 'queued').map(({ key, item }) => <Message key={key} prompt={item} tag="queued" />)}
      {keyed(view.cancelled, 'cancelled').map(({ key, item }) => <Message key={key} prompt={item} tag="cancelled" />)}
    </>
  )
}

/**
 * The expanded session: the transcript above a pinned composer. It draws what the run stream and the
 * composer machine hold; both live in the orb's workspace machine, so collapsing loses nothing.
 */
export function SessionWorkspace({ title, stream, composer, onCollapse, orbRef }: Props) {
  const view = useSelector(stream, (snapshot) => snapshot.context.view)
  const draft = useSelector(composer, (snapshot) => snapshot.context.draft)
  const sending = useSelector(composer, (snapshot) => snapshot.matches('sending'))
  const sendError = useSelector(composer, (snapshot) => snapshot.context.error)
  const connection = useActorRef(connectionMachine)
  const usage = useSelector(connection, (snapshot) => snapshot.context.view?.usage ?? null)
  const scroll = useActorRef(transcriptScrollMachine)
  const scrollerRef = useCallback((scroller: HTMLDivElement | null) => {
    if (!scroller) return undefined
    scroll.send({ type: 'ATTACH', scroller })
    return () => scroll.send({ type: 'DETACH' })
  }, [scroll])
  const headingId = useId()
  const promptId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const headingRef = useCallback((heading: HTMLElement | null) => heading?.focus({ preventScroll: true }), [])

  const state = view.state ?? 'idle'
  const running = state === 'running'
  // The core words the error; the kind only chooses what to offer. Manage usage comes from the connection.
  const error = view.error?.message ?? null
  const offerUsage = view.error?.kind === 'usage_limit' && usage !== null
  const manage = () => connection.send({ type: 'REQUEST', action: 'manage_usage' })
  const send = () => composer.send({ type: 'SEND' })
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The board listens for keys on the window: plain keys typed here (and Escape, which collapses)
    // must not also switch its tool, nudge its selection or clear it.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onCollapse()
      orbRef.current?.focus()
    }
    if (event.key === 'Escape' || !(event.metaKey || event.ctrlKey || event.altKey)) event.nativeEvent.stopImmediatePropagation()
  }

  return createPortal(
    <section className="agent-workspace" aria-labelledby={headingId} data-run={state} onKeyDown={onKeyDown}>
      <header className="agent-header">
        <span className="agent-mark" aria-hidden="true" />
        <h1 id={headingId} tabIndex={-1} ref={headingRef}>{title}</h1>
        <output className="agent-run-status">
          <i className="agent-status-dot" aria-hidden="true" />
          <span>{RUN_LABEL[state]}</span>
        </output>
        <button type="button" className="agent-icon-button" aria-label="Collapse session" title="Collapse session (Esc)" onClick={() => { onCollapse(); orbRef.current?.focus() }}>
          <MinimizeIcon size={16} />
        </button>
      </header>
      <section className="agent-conversation" aria-label="Conversation">
        <div className="agent-transcript" ref={scrollerRef} role="log" aria-label="Transcript">
          <div>
            <Transcript view={view} name={title} />
            {state === 'interrupted' && (
              <p className="agent-alert" data-kind="interrupted">
                <span>Morgan closed while this session was running. It has not resumed.</span>
                <button type="button" className="agent-secondary agent-resume" disabled={sending} onClick={() => composer.send({ type: 'RESUME' })}>Resume</button>
              </p>
            )}
            {view.closed && <p className="agent-alert" role="alert" data-kind="failure">Lost the connection to this session's updates. Close the app and open it again to reconnect.</p>}
            {error && (
              <p className="agent-alert" role="alert" data-kind={view.error?.kind === 'usage_limit' ? 'limit' : 'failure'}>
                {offerUsage && <a href={usage.url} onClick={(event) => { event.preventDefault(); manage() }}>Manage usage</a>}
                <span>{error}</span>
              </p>
            )}
          </div>
        </div>
        <form className="agent-composer" onSubmit={(event) => { event.preventDefault(); send(); inputRef.current?.focus() }}>
          <div className="agent-composer-box">
            <label className="agent-sr-only" htmlFor={promptId}>Message {title}</label>
            <textarea
              id={promptId}
              ref={inputRef}
              rows={2}
              placeholder={`Message ${title}…`}
              value={draft}
              onChange={(event) => composer.send({ type: 'TYPE', text: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  send()
                }
              }}
            />
            <div className="agent-composer-actions">
              {running && (
                <button type="button" className="agent-secondary" onClick={() => { composer.send({ type: 'STOP' }); inputRef.current?.focus() }}>
                  <StopIcon size={14} /> Stop run
                </button>
              )}
              <button type="submit" className="agent-send" aria-label="Send message" title="Send message (Ctrl or Cmd + Enter)" disabled={sending || draft.trim() === ''}>
                <ArrowRightIcon size={16} />
              </button>
            </div>
          </div>
          <div className="agent-composer-meta">
            <span className={sendError ? 'agent-composer-error' : undefined} role={sendError ? 'alert' : undefined}>
              {sendError || (running ? 'Follow-ups are queued while the agent runs.' : 'Ctrl or Cmd + Enter to send')}
            </span>
            {usage && <ConnectionUsageIndicator usage={usage} onManage={manage} />}
          </div>
        </form>
      </section>
    </section>,
    document.body,
  )
}
