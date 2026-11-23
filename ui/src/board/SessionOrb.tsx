import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, useRef, type CSSProperties } from 'react'
import { subscribeSession } from '../session/sessionCore'
import { sessionWorkspaceMachine } from '../session/sessionWorkspaceMachine'
import { SessionWorkspace } from '../session/SessionWorkspace'
import { reportEvent } from '../telemetry'
import type { SessionSummary } from '../session/sessionCore'
import { orbHub } from './orb/orbEnvironment'
import { orbMachine } from './orb/orbMachine'
import { runLabel } from './sessionSummaries'

type Props = {
  nodeId: string
  /** The session this node shows; its run events drive the orb. */
  sessionId: string
  selected: boolean
  style: CSSProperties
  /** Absent until the first read of the session returns. */
  session: SessionSummary | undefined
}

/** A press that moves farther than this is a drag of the node. */
const DRAG_SLOP = 4
const ORB_INPUT = { hub: orbHub }

/**
 * A session on the board: an 82 px orb, the session's name and its run status. Clicking it, or
 * pressing Enter or Space on it, opens the workspace; the orb reports `aria-expanded` for it.
 * The workspace machine owns the run stream and the composer, so collapsing keeps both.
 *
 * The orb is drawn in CSS until the lazily loaded WebGL scene is ready, and stays CSS when the
 * scene cannot load. Both read `data-run` and `data-selected` from this button.
 */
export function SessionOrb({ nodeId, sessionId, selected, style, session }: Props) {
  // The run stream says Running the moment a run starts; the summary poll covers the time before
  // the stream connects and a stream that cannot start.
  const workspace = useActorRef(sessionWorkspaceMachine, { input: { sessionId, subscribe: subscribeSession, report: reportEvent } })
  const open = useSelector(workspace, (snapshot) => snapshot.matches('open'))
  const stream = useSelector(workspace, (snapshot) => snapshot.children['stream'])
  const composer = useSelector(workspace, (snapshot) => snapshot.children['composer'])
  const activity = useSelector(workspace, (snapshot) => snapshot.children['activity'])
  const tools = useSelector(workspace, (snapshot) => snapshot.children['tools'])
  const changes = useSelector(workspace, (snapshot) => snapshot.children['changes'])
  const streamed = useSelector(stream, (snapshot) => snapshot?.context.view.state)
  const buttonRef = useRef<HTMLButtonElement>(null)
  // Where the pointer went down: a click that ends elsewhere is the end of a drag, not an open.
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const state = streamed ?? session?.state
  const label = runLabel(state)
  const title = session?.title ?? 'Session'
  const actor = useActorRef(orbMachine, { input: ORB_INPUT })
  const live = useSelector(actor, (snapshot) => snapshot.matches('live'))
  const canvasRef = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return undefined
    actor.send({ type: 'ATTACH', canvas })
    return () => actor.send({ type: 'DETACH' })
  }, [actor])
  return (
    <>
    <button
      ref={buttonRef}
      type="button"
      className="node node--session"
      style={style}
      aria-expanded={open}
      onPointerDown={(event) => { downAt.current = { x: event.clientX, y: event.clientY } }}
      onClick={(event) => {
        const start = downAt.current
        downAt.current = null
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_SLOP) return
        workspace.send({ type: 'TOGGLE' })
      }}
      aria-label={`${title}, ${label}`}
      data-node-id={nodeId}
      data-session-id={sessionId}
      data-run={state === 'running' ? 'running' : 'idle'}
      data-selected={selected || undefined}
      data-open={open || undefined}
    >
      <span className="agent-orb session-sphere" aria-hidden="true" data-gl={live || undefined}>
        <span className="agent-orb-body" />
        <canvas ref={canvasRef} className="agent-orb-canvas" width={82} height={82} />
      </span>
      <strong className="session-node__name">{title}</strong>
      <span className="session-node__status">
        <i className="session-node__dot" aria-hidden="true" />
        <span>{label}</span>
      </span>
    </button>
    {open && stream && composer && activity && tools && changes && (
      <SessionWorkspace title={title} stream={stream} composer={composer} activity={activity} tools={tools} changes={changes} orbRef={buttonRef} onCollapse={() => workspace.send({ type: 'CLOSE' })} />
    )}
    </>
  )
}
