// The transcript and the run's alerts. `transcriptRows` decides what shows; this file only draws
// each kind of row. Each part selects only what it shows, so a streamed frame re-renders the tail
// and not the rows above it.
import { useSelector } from '@xstate/react'
import { memo, useMemo } from 'react'
import type { ActorRefFrom } from 'xstate'
import { ArrowClockwiseIcon, CaretRightIcon, FileIcon } from '../icons'
import type { connectionMachine } from '../settings/connectionMachine'
import { requestSettings } from '../settings/openSettings'
import type { activityTabsMachine } from './activityTabs'
import { AssistantMarkdown } from './AssistantMarkdown'
import type { changesMachine } from './changesMachine'
import type { composerMachine } from './composer'
import type { AssistantItem, ErrorKind, Prompt, TranscriptItem } from './sessionCore'
import type { sessionStreamMachine } from './sessionStream'
import { ToolLine } from './ToolLine'
import type { toolDisclosureMachine } from './toolDisclosure'
import { oneLine, partKey } from './toolLines'
import { transcriptRows, type EditPreview, type EditRow, type ToolRow } from './transcriptRows'
import { awaitingModel, pendingLine, recovery } from './transcriptView'

type Stream = ActorRefFrom<typeof sessionStreamMachine>
type Composer = ActorRefFrom<typeof composerMachine>
type Tools = ActorRefFrom<typeof toolDisclosureMachine>
type Activity = ActorRefFrom<typeof activityTabsMachine>
type Changes = ActorRefFrom<typeof changesMachine>

export type TranscriptProps = {
  stream: Stream
  tools: Tools
  activity: Activity
  changes: Changes
  name: string
  editPreviews?: Readonly<Record<string, EditPreview>> | undefined
}

const Assistant = ({ item, name }: { item: AssistantItem; name: string }) => {
  if ('Text' in item) {
    return (
      <article className="agent-message" aria-label={name}>
        <AssistantMarkdown text={item.Text.text} />
        {item.Text.cut_off && <span className="agent-tag" data-tag="cut-off">Cut off</span>}
      </article>
    )
  }
  if ('Reasoning' in item) return item.Reasoning.summary ? <p className="agent-reasoning">{item.Reasoning.summary}</p> : null
  return null
}

function Message({ prompt, tag }: { prompt: Prompt; tag?: 'queued' | 'cancelled' }) {
  return (
    <article className="agent-message agent-message-user" aria-label="Your message" data-state={tag}>
      <p>{prompt.text}</p>
      {tag && <span className="agent-tag" data-tag={tag}>{tag === 'queued' ? 'Queued' : 'Cancelled'}</span>}
    </article>
  )
}

/**
 * Where requests start sending less. Everything above stays here as it was; the divider says what
 * the model gets instead, and a summary can be read in full.
 */
function Compacted({ summary }: { summary: string | null }) {
  return (
    <div className="agent-compacted">
      <span className="agent-compacted-label">
        Compacted · {summary === null ? 'older tool output left out of the model’s context' : 'the model now gets a summary of the messages above'}
      </span>
      {summary !== null && (
        <details className="agent-compacted-summary">
          <summary><CaretRightIcon size={12} />Summary</summary>
          <p>{summary}</p>
        </details>
      )}
    </div>
  )
}

/**
 * One stored item. Memoized: an item never changes once stored, so a streamed frame re-renders
 * none of the rows above it.
 */
const Item = memo(function Item({ item, name }: { item: TranscriptItem; name: string }) {
  if ('User' in item) return <Message prompt={item.User} />
  if ('Assistant' in item) return <Assistant item={item.Assistant} name={name} />
  if ('Notice' in item) return <p className="agent-notice">{item.Notice}</p>
  if ('Compaction' in item) return <Compacted summary={item.Compaction.summary} />
  return null
})

/** A tool call's line; which lines are open, current and shown in full lives in the tools machine. */
function Tool({ row, tools }: { row: ToolRow; tools: Tools }) {
  const { call } = row
  const open = useSelector(tools, (snapshot) => snapshot.context.open.includes(call.id))
  const current = useSelector(tools, (snapshot) => snapshot.context.current === call.id)
  const full = useSelector(tools, ({ context }) => ({
    arguments: context.full.includes(partKey(call.id, 'arguments')),
    result: context.full.includes(partKey(call.id, 'result')),
    error: context.full.includes(partKey(call.id, 'error')),
  }), (a, b) => a.arguments === b.arguments && a.result === b.result && a.error === b.error)
  return <ToolLine id={call.id} name={call.name} args={call.arguments} outcome={row.outcome} status={row.status} open={open} current={current} full={full} tools={tools} />
}

/** A finished edit as its diff summary; activating it opens the turn in Changes. */
function Edit({ row: { preview }, activity, changes }: { row: EditRow; activity: Activity; changes: Changes }) {
  return (
    <button type="button" className="agent-edit-preview" title="View diff in Changes" onClick={() => {
      activity.send({ type: 'SELECT', tab: 'changes' })
      changes.send({ type: 'SELECT', turn: preview.turn })
    }}>
      <FileIcon size={16} />
      <span className="agent-edit-preview-title">{oneLine(preview.title)}</span>
      <span className="agent-edit-counts">
        {preview.added > 0 && <span data-edit="added">+{preview.added}</span>}
        {preview.removed > 0 && <span data-edit="removed">−{preview.removed}</span>}
      </span>
      <CaretRightIcon size={12} />
    </button>
  )
}

function Rows({ stream, tools, name, activity, changes, editPreviews }: TranscriptProps) {
  const items = useSelector(stream, (snapshot) => snapshot.context.view.items)
  const running = useSelector(stream, (snapshot) => snapshot.context.view.tools)
  const state = useSelector(stream, (snapshot) => snapshot.context.view.state)
  const rows = useMemo(() => transcriptRows({ items, tools: running, state }, editPreviews), [items, running, state, editPreviews])
  return rows.map((row) => {
    switch (row.kind) {
      case 'item':
        return <Item key={row.key} item={row.item} name={name} />
      case 'tool':
        return <Tool key={row.key} row={row} tools={tools} />
      case 'edit':
        return <Edit key={row.key} row={row} activity={activity} changes={changes} />
      case 'group':
        return (
          <details className="agent-tool-group" key={row.key}>
            <summary><CaretRightIcon size={12} />{row.calls.length} tool calls</summary>
            {row.calls.map((call) => <Tool key={call.key} row={call} tools={tools} />)}
          </details>
        )
    }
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
  const retrying = useSelector(stream, (snapshot) => snapshot.context.view.retrying)
  const compacting = useSelector(stream, (snapshot) => snapshot.context.view.compacting)
  return (
    <>
      {Object.entries(partial).map(([id, text]) => (
        <article key={id} className="agent-message" aria-label={name}>
          <AssistantMarkdown text={text} streaming />
        </article>
      ))}
      {waiting && <p className="agent-pending">{pendingLine(name, { retrying, compacting })}</p>}
      {keyedPrompts(queued, 'queued').map(({ key, prompt }) => <Message key={key} prompt={prompt} tag="queued" />)}
      {keyedPrompts(cancelled, 'cancelled').map(({ key, prompt }) => <Message key={key} prompt={prompt} tag="cancelled" />)}
    </>
  )
}

export function Transcript(props: TranscriptProps) {
  const { stream, name } = props
  const empty = useSelector(stream, ({ context: { view } }) => view.items.length === 0 && Object.keys(view.partial).length === 0 && view.queued.length === 0 && view.cancelled.length === 0 && view.state !== 'running')
  if (empty) {
    return (
      <div className="agent-empty">
        <strong>Ask {name} to work on this board</strong>
        <p>Write a message below.</p>
      </div>
    )
  }
  return (
    <>
      <Rows {...props} />
      <Tail stream={stream} name={name} />
    </>
  )
}

type Connection = ActorRefFrom<typeof connectionMachine>

/** The alert's look: a usage limit and a budget pause are not failures. */
function alertKind(kind: ErrorKind | null) {
  if (kind === 'usage_limit') return 'limit'
  return kind === 'budget' ? 'paused' : 'failure'
}

/**
 * A failed or paused run: what went wrong and its way out by error kind (Manage usage, Open
 * Settings, Retry, Continue). Continue runs the stored transcript again, as Retry does, and only
 * when the person presses it.
 */
function Failure({ stream, composer, connection }: { stream: Stream; composer: Composer; connection: Connection }) {
  const state = useSelector(stream, (snapshot) => snapshot.context.view.state)
  const error = useSelector(stream, (snapshot) => snapshot.context.view.error)
  const busy = useSelector(composer, (snapshot) => !snapshot.matches('idle'))
  const usage = useSelector(connection, (snapshot) => snapshot.context.view?.usage ?? null)
  if (!error) return null
  const way = recovery(error.kind)
  const resumable = state === 'paused' && (way.primary === 'continue' || way.resume)
  return (
    <div className="agent-alert" role="alert" data-kind={alertKind(error.kind)}>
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
        {way.retry && state === 'failed' && (
          <button type="button" className="agent-secondary agent-retry" disabled={busy} onClick={() => composer.send({ type: 'RETRY' })}>
            <ArrowClockwiseIcon size={14} /> Retry
          </button>
        )}
        {resumable && (
          <button type="button" className="agent-secondary agent-resume" data-primary={way.primary === 'continue' || undefined} disabled={busy} onClick={() => composer.send({ type: 'RETRY' })}>
            Continue
          </button>
        )}
      </span>
    </div>
  )
}

/** The run's ending, when it needs the reader: interrupted, a lost stream, or a failure with its way out. */
export function Alerts({ stream, composer, connection }: { stream: Stream; composer: Composer; connection: Connection }) {
  const state = useSelector(stream, (snapshot) => snapshot.context.view.state)
  const closed = useSelector(stream, (snapshot) => snapshot.context.view.closed)
  const busy = useSelector(composer, (snapshot) => !snapshot.matches('idle'))
  return (
    <>
      {state === 'interrupted' && (
        <p className="agent-alert" data-kind="interrupted">
          <span>Morgan closed while this session was running. It has not resumed.</span>
          <button type="button" className="agent-secondary agent-resume" disabled={busy} onClick={() => composer.send({ type: 'RESUME' })}>Resume</button>
        </p>
      )}
      {closed && <p className="agent-alert" role="alert" data-kind="failure">Lost the connection to this session's updates. Close the app and open it again to reconnect.</p>}
      <Failure stream={stream} composer={composer} connection={connection} />
    </>
  )
}
