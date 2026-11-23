import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ActorRefFrom } from 'xstate'
import { MinimizeIcon, PaperPlaneTiltIcon, SidebarIcon, StopIcon } from '../icons'
import { ConnectionUsageIndicator } from '../settings/ConnectionUsageIndicator'
import { connectionMachine } from '../settings/connectionMachine'
import { Activity, type ActivityContent } from './Activity'
import type { activityTabsMachine } from './activityTabs'
import type { changesMachine } from './changesMachine'
import type { composerMachine } from './composer'
import type { SessionState } from './sessionCore'
import type { sessionStreamMachine } from './sessionStream'
import type { toolDisclosureMachine } from './toolDisclosure'
import { Alerts, Transcript } from './Transcript'
import type { EditPreview } from './transcriptRows'
import { transcriptScrollMachine } from './transcriptScroll'
import { pageScroll } from './transcriptView'
import { tokenSummary } from './sessionUsage'
import './session.css'

const RUN_LABEL: Record<Exclude<SessionState, 'running'>, string> = { interrupted: 'Interrupted', idle: 'Ready', completed: 'Ready', stopped: 'Stopped', failed: 'Failed', paused: 'Paused' }

type Props = {
  title: string
  stream: ActorRefFrom<typeof sessionStreamMachine>
  composer: ActorRefFrom<typeof composerMachine>
  composerControls?: ReactNode
  scope?: string
  statusLabel?: string
  transcriptNotice?: ReactNode
  activityContent?: ActivityContent
  editPreviews?: Readonly<Record<string, EditPreview>> | undefined
  /** The activity pane's tab selection; it lives in the workspace machine so collapsing keeps it. */
  activity: ActorRefFrom<typeof activityTabsMachine>
  /** Which tool lines are open and which is current; it lives in the workspace machine too. */
  tools: ActorRefFrom<typeof toolDisclosureMachine>
  /** What the session changed, turn by turn; it reads while the workspace is open. */
  changes: ActorRefFrom<typeof changesMachine>
  /** Collapses the workspace and returns focus to the orb. */
  onCollapse: () => void
  /** Focus lands here when the workspace opens; the orb's button is the way back. */
  orbRef: RefObject<HTMLElement | null>
}

/**
 * Under the message box: why a message was not sent or that follow-ups queue, the tokens the
 * session used, and the plan link from the connection. Nothing when there is none of these.
 */
function ComposerMeta({ stream, composer, connection }: {
  stream: ActorRefFrom<typeof sessionStreamMachine>
  composer: ActorRefFrom<typeof composerMachine>
  connection: ActorRefFrom<typeof connectionMachine>
}) {
  const running = useSelector(stream, (snapshot) => snapshot.context.view.state === 'running')
  const tokens = tokenSummary(useSelector(stream, (snapshot) => snapshot.context.view.totals))
  const sendError = useSelector(composer, (snapshot) => snapshot.context.error)
  const usage = useSelector(connection, (snapshot) => snapshot.context.view?.usage ?? null)
  if (!sendError && !running && !usage && !tokens) return null
  return (
    <div className="agent-composer-meta">
      {(sendError || running) && (
        <span className={sendError ? 'agent-composer-error' : undefined} role={sendError ? 'alert' : undefined}>
          {sendError || 'Follow-ups are queued while the agent runs.'}
        </span>
      )}
      {tokens && <span className="agent-session-tokens" title={tokens.detail}>{tokens.label}<span className="agent-sr-only"> used by this session: {tokens.detail}</span></span>}
      {usage && <ConnectionUsageIndicator usage={usage} onManage={() => connection.send({ type: 'REQUEST', action: 'manage_usage' })} />}
    </div>
  )
}

/**
 * The expanded session: the transcript above a pinned composer, and the activity pane. It draws
 * what the run stream and the composer machine hold; both live in the orb's workspace machine, so
 * collapsing loses nothing. The transcript (`Transcript.tsx`) and the activity pane (`Activity.tsx`)
 * select only what they show; this is the shell: header, layout and composer.
 */
export function SessionWorkspace({ title, stream, composer, composerControls, scope, statusLabel, transcriptNotice, activityContent, editPreviews, activity, tools, changes, onCollapse, orbRef }: Props) {
  const state = useSelector(stream, (snapshot) => snapshot.context.view.state) ?? 'idle'
  const draft = useSelector(composer, (snapshot) => snapshot.context.draft)
  const sending = useSelector(composer, (snapshot) => snapshot.matches('sending'))
  const connection = useActorRef(connectionMachine)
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
  const activityOpen = useSelector(activity, (snapshot) => snapshot.context.open)
  const promptId = useId()
  const sendHintId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const headingRef = useCallback((heading: HTMLElement | null) => heading?.focus({ preventScroll: true }), [])

  const running = state === 'running'
  const send = () => composer.send({ type: 'SEND' })
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The board listens for keys on the window: plain keys typed here (and Escape, which collapses)
    // must not also switch its tool, nudge its selection or clear it.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && !(event.target instanceof HTMLSelectElement)) {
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
        {scope && <span className="agent-session-scope" title={scope}>{scope}</span>}
        {state !== 'running' && (
          <output className="agent-run-status">
            <i className="agent-status-dot" aria-hidden="true" />
            <span>{statusLabel ?? RUN_LABEL[state]}</span>
          </output>
        )}
        <button type="button" className="agent-icon-button" aria-label="Collapse session" title="Collapse session (Esc)" onClick={() => { onCollapse(); orbRef.current?.focus() }}>
          <MinimizeIcon size={16} />
        </button>
        <button
          type="button"
          className="agent-icon-button agent-activity-toggle"
          aria-label="Activity sidebar"
          title={activityOpen ? 'Hide Activity sidebar' : 'Show Activity sidebar'}
          aria-expanded={activityOpen}
          aria-controls={activityId}
          onClick={() => activity.send({ type: 'TOGGLE' })}
        >
          <SidebarIcon size={18} />
        </button>
      </header>
      <div className="agent-body" data-activity-open={activityOpen}>
        <section className="agent-conversation" aria-label="Conversation">
          <div className="agent-transcript" ref={scrollerRef} role="log" aria-label="Transcript">
            <div>
              <Transcript stream={stream} tools={tools} name={title} activity={activity} changes={changes} editPreviews={editPreviews} />
              <Alerts stream={stream} composer={composer} connection={connection} />
              {transcriptNotice}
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
                {composerControls}
                {running && (
                  <button type="button" className="agent-secondary" onClick={() => { composer.send({ type: 'STOP' }); inputRef.current?.focus() }}>
                    <StopIcon size={14} /> Stop run
                  </button>
                )}
                <div className="agent-send-control">
                  <button type="submit" className="agent-send" aria-label="Send message" aria-describedby={sendHintId} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={sending || draft.trim() === ''}>
                    <PaperPlaneTiltIcon size={16} />
                  </button>
                  <span id={sendHintId} className="agent-send-hint" role="tooltip">Ctrl or Cmd + Enter to send</span>
                </div>
              </div>
            </div>
            <ComposerMeta stream={stream} composer={composer} connection={connection} />
          </form>
        </section>
        <Activity activity={activity} changes={changes} id={activityId} content={activityContent} />
      </div>
    </section>,
    document.body,
  )
}
