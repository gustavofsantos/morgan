import { useActorRef, useSelector } from '@xstate/react'
import { memo, useCallback, useId, useMemo, useRef, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ActorRefFrom } from 'xstate'
import { ChangesPanel } from './ChangesPanel'
import type { changesMachine } from './changesMachine'
import { ArrowClockwiseIcon, ArrowRightIcon, MinimizeIcon, StopIcon } from '../icons'
import { ConnectionUsageIndicator } from '../settings/ConnectionUsageIndicator'
import { connectionMachine } from '../settings/connectionMachine'
import { requestSettings } from '../settings/openSettings'
import { ACTIVITY_TABS, tabAfterKey, type activityTabsMachine, type ActivityTab } from './activityTabs'
import type { composerMachine } from './composer'
import type { AssistantItem, Prompt, SessionState, TranscriptItem } from './sessionCore'
import type { sessionStreamMachine } from './sessionStream'
import { transcriptScrollMachine } from './transcriptScroll'
import { ToolLine } from './ToolLine'
import type { toolDisclosureMachine } from './toolDisclosure'
import { partKey } from './toolLines'
import { awaitingModel, pageScroll, recovery, toolOutcomes, toolStatus } from './transcriptView'
import './session.css'

const RUN_LABEL: Record<SessionState, string> = { interrupted: 'Interrupted', idle: 'Ready', completed: 'Ready', running: 'Running', stopped: 'Stopped', failed: 'Failed' }
const TAB_LABEL: Record<ActivityTab, string> = { changes: 'Changes', context: 'Context' }

type Stream = ActorRefFrom<typeof sessionStreamMachine>
type Composer = ActorRefFrom<typeof composerMachine>
type Tools = ActorRefFrom<typeof toolDisclosureMachine>
type Changes = ActorRefFrom<typeof changesMachine>

type Props = {
  title: string
  stream: Stream
  composer: Composer
  /** The activity pane's tab selection; it lives in the workspace machine so collapsing keeps it. */
  activity: ActorRefFrom<typeof activityTabsMachine>
  /** Which tool lines are open and which is current; it lives in the workspace machine too. */
  tools: Tools
  /** What the session changed, turn by turn; it reads while the workspace is open. */
  changes: Changes
  /** Collapses the workspace and returns focus to the orb. */
  onCollapse: () => void
  /** Focus lands here when the workspace opens; the orb's button is the way back. */
  orbRef: RefObject<HTMLElement | null>
}

const Assistant = ({ item, name }: { item: AssistantItem; name: string }) => {
  if ('Text' in item) {
    return (
      <article className="agent-message">
        <header>
          <strong>{name}</strong>
          {item.Text.cut_off && <span className="agent-tag" data-tag="cut-off">Cut off</span>}
        </header>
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
 * One stored item. Memoized: an item never changes once stored and a call's status changes rarely,
 * so a streamed frame re-renders none of the rows above it.
 */
const Row = memo(function Row({ item, name }: { item: TranscriptItem; name: string }) {
  if ('User' in item) return <Message prompt={item.User} />
  if ('Assistant' in item) return <Assistant item={item.Assistant} name={name} />
  if ('Notice' in item) return <p className="agent-notice">{item.Notice}</p>
  return null
})

/** The stored items. Re-renders when an item lands, a tool starts or ends, or a line opens; not on each delta. */
function Items({ stream, tools, name }: { stream: Stream; tools: Tools; name: string }) {
  const items = useSelector(stream, (snapshot) => snapshot.context.view.items)
  const running = useSelector(stream, (snapshot) => snapshot.context.view.tools)
  const state = useSelector(stream, (snapshot) => snapshot.context.view.state)
  const open = useSelector(tools, (snapshot) => snapshot.context.open)
  const current = useSelector(tools, (snapshot) => snapshot.context.current)
  const full = useSelector(tools, (snapshot) => snapshot.context.full)
  const outcomes = useMemo(() => toolOutcomes(items), [items])
  return items.map((item, index) => {
    // Items only grow at the end, so a position names an item for good.
    const key = `item-${index}`
    if ('Assistant' in item && 'ToolCall' in item.Assistant) {
      const call = item.Assistant.ToolCall
      return (
        <ToolLine
          key={key}
          id={call.id}
          name={call.name}
          args={call.arguments}
          outcome={outcomes.get(call.id) ?? null}
          status={toolStatus(call.id, outcomes, running, state)}
          open={open.includes(call.id)}
          current={current === call.id}
          full={{ arguments: full.includes(partKey(call.id, 'arguments')), result: full.includes(partKey(call.id, 'result')), error: full.includes(partKey(call.id, 'error')) }}
          tools={tools}
        />
      )
    }
    return <Row key={key} item={item} name={name} />
  })
}

/**
 * Keys for a queue, which shrinks at its head: the text and how many equal messages came before it.
 */
function keyedPrompts(list: readonly Prompt[], kind: 'queued' | 'cancelled') {
  const seen = new Map<string, number>()
  return list.map((prompt) => {
    const count = seen.get(prompt.text) ?? 0
    seen.set(prompt.text, count + 1)
    return { key: `${kind}-${count}-${prompt.text}`, prompt }
  })
}

/** What is still moving: streamed text, the wait for the model, and the queue. Re-renders per frame. */
function Tail({ stream, name }: { stream: Stream; name: string }) {
  const partial = useSelector(stream, (snapshot) => snapshot.context.view.partial)
  const queued = useSelector(stream, (snapshot) => snapshot.context.view.queued)
  const cancelled = useSelector(stream, (snapshot) => snapshot.context.view.cancelled)
  const waiting = useSelector(stream, (snapshot) => awaitingModel(snapshot.context.view))
  return (
    <>
      {Object.entries(partial).map(([id, text]) => (
        <article key={id} className="agent-message">
          <header><strong>{name}</strong></header>
          <p className="agent-streaming">{text}</p>
        </article>
      ))}
      {waiting && <p className="agent-pending">{name} is working…</p>}
      {keyedPrompts(queued, 'queued').map(({ key, prompt }) => <Message key={key} prompt={prompt} tag="queued" />)}
      {keyedPrompts(cancelled, 'cancelled').map(({ key, prompt }) => <Message key={key} prompt={prompt} tag="cancelled" />)}
    </>
  )
}

function Transcript({ stream, tools, name }: { stream: Stream; tools: Tools; name: string }) {
  const empty = useSelector(stream, ({ context: { view } }) => view.items.length === 0 && Object.keys(view.partial).length === 0 && view.queued.length === 0 && view.cancelled.length === 0 && view.state !== 'running')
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
      <Items stream={stream} tools={tools} name={name} />
      <Tail stream={stream} name={name} />
    </>
  )
}

/** The run's ending, when it needs the reader: interrupted, a lost stream, or a failure with its way out. */
function Alerts({ stream, composer, connection }: { stream: Stream; composer: Composer; connection: ActorRefFrom<typeof connectionMachine> }) {
  const state = useSelector(stream, (snapshot) => snapshot.context.view.state)
  const error = useSelector(stream, (snapshot) => snapshot.context.view.error)
  const closed = useSelector(stream, (snapshot) => snapshot.context.view.closed)
  const busy = useSelector(composer, (snapshot) => !snapshot.matches('idle'))
  const usage = useSelector(connection, (snapshot) => snapshot.context.view?.usage ?? null)
  const way = recovery(error?.kind ?? null)
  const retry = way.retry && state === 'failed'
  return (
    <>
      {state === 'interrupted' && (
        <p className="agent-alert" data-kind="interrupted">
          <span>Morgan closed while this session was running. It has not resumed.</span>
          <button type="button" className="agent-secondary agent-resume" disabled={busy} onClick={() => composer.send({ type: 'RESUME' })}>Resume</button>
        </p>
      )}
      {closed && <p className="agent-alert" role="alert" data-kind="failure">Lost the connection to this session's updates. Close the app and open it again to reconnect.</p>}
      {error && (
        <div className="agent-alert" role="alert" data-kind={error.kind === 'usage_limit' ? 'limit' : 'failure'}>
          {way.primary === 'manage_usage' && usage && (
            <a href={usage.url} onClick={(event) => { event.preventDefault(); connection.send({ type: 'REQUEST', action: 'manage_usage' }) }}>Manage usage</a>
          )}
          <span className="agent-alert-text">
            {error.message}
            {way.hint && <span className="agent-alert-hint"> {way.hint}</span>}
          </span>
          <span className="agent-alert-actions">
            {way.primary === 'settings' && (
              <button type="button" className="agent-secondary agent-resume" onClick={requestSettings}>Open Settings</button>
            )}
            {retry && (
              <button type="button" className="agent-secondary agent-retry" disabled={busy} onClick={() => composer.send({ type: 'RETRY' })}>
                <ArrowClockwiseIcon size={14} /> Retry
              </button>
            )}
          </span>
        </div>
      )}
    </>
  )
}

/** Changes and Context, as tabs. Context fills in with #67; until then it says what will show. */
function Activity({ activity, changes, headingId }: { activity: Props['activity']; changes: Changes; headingId: string }) {
  const tab = useSelector(activity, (snapshot) => snapshot.context.tab)
  const prefix = useId()
  const tabId = (name: ActivityTab) => `${prefix}-tab-${name}`
  const panelId = (name: ActivityTab) => `${prefix}-panel-${name}`
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabAfterKey(tab, event.key)
    if (!next) return
    event.preventDefault()
    activity.send({ type: 'KEY', key: event.key })
    document.getElementById(tabId(next))?.focus()
  }
  return (
    <aside className="agent-inspector" aria-labelledby={headingId}>
      <header className="agent-pane-header"><h2 id={headingId}>Activity</h2></header>
      <div className="agent-tabs" role="tablist" aria-label="Activity views">
        {ACTIVITY_TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={tabId(name)}
            aria-controls={panelId(name)}
            aria-selected={tab === name}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => activity.send({ type: 'SELECT', tab: name })}
            onKeyDown={onKeyDown}
          >
            {TAB_LABEL[name]}
          </button>
        ))}
      </div>
      {ACTIVITY_TABS.map((name) => (
        <section key={name} id={panelId(name)} className="agent-inspector-panel" role="tabpanel" aria-labelledby={tabId(name)} hidden={tab !== name} tabIndex={0}>
          {name === 'changes' ? (
            <ChangesPanel changes={changes} />
          ) : (
            <div className="agent-empty">
              <strong>No context attached</strong>
              <p>Nodes you attach to a message show here.</p>
            </div>
          )}
        </section>
      ))}
    </aside>
  )
}

/**
 * The expanded session: the transcript above a pinned composer, and the activity pane. It draws
 * what the run stream and the composer machine hold; both live in the orb's workspace machine, so
 * collapsing loses nothing. Each part selects only what it shows, so a streamed frame re-renders
 * the tail of the transcript and not the items above it.
 */
export function SessionWorkspace({ title, stream, composer, activity, tools, changes, onCollapse, orbRef }: Props) {
  const state = useSelector(stream, (snapshot) => snapshot.context.view.state) ?? 'idle'
  const draft = useSelector(composer, (snapshot) => snapshot.context.draft)
  const sending = useSelector(composer, (snapshot) => snapshot.matches('sending'))
  const sendError = useSelector(composer, (snapshot) => snapshot.context.error)
  const connection = useActorRef(connectionMachine)
  const usage = useSelector(connection, (snapshot) => snapshot.context.view?.usage ?? null)
  const scroll = useActorRef(transcriptScrollMachine)
  const scroller = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return undefined
    scroller.current = element
    scroll.send({ type: 'ATTACH', scroller: element })
    return () => {
      scroller.current = null
      scroll.send({ type: 'DETACH' })
    }
  }, [scroll])
  const headingId = useId()
  const activityId = useId()
  const promptId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const headingRef = useCallback((heading: HTMLElement | null) => heading?.focus({ preventScroll: true }), [])

  const running = state === 'running'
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
      <div className="agent-body">
        <section className="agent-conversation" aria-label="Conversation">
          <div className="agent-transcript" ref={scrollerRef} role="log" aria-label="Transcript">
            <div>
              <Transcript stream={stream} tools={tools} name={title} />
              <Alerts stream={stream} composer={composer} connection={connection} />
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
                  // The transcript is not a tab stop; Page Up and Page Down scroll it from the message box.
                  const page = pageScroll(event.key, scroller.current)
                  if (page !== null) {
                    event.preventDefault()
                    scroller.current?.scrollBy({ top: page })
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
        <Activity activity={activity} changes={changes} headingId={activityId} />
      </div>
    </section>,
    document.body,
  )
}
