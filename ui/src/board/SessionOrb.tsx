import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, type CSSProperties } from 'react'
import { subscribeSession } from '../session/sessionCore'
import { sessionStreamMachine } from '../session/sessionStream'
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

const ORB_INPUT = { hub: orbHub }

/**
 * A session on the board: an 82 px orb, the session's name and its run status. The workspace it
 * opens arrives with the transcript, so the orb reports `aria-expanded="false"` until then.
 *
 * The orb is drawn in CSS until the lazily loaded WebGL scene is ready, and stays CSS when the
 * scene cannot load. Both read `data-run` and `data-selected` from this button.
 */
export function SessionOrb({ nodeId, sessionId, selected, style, session }: Props) {
  // The run stream says Running the moment a run starts; the summary poll covers the time before
  // the stream connects and a stream that cannot start.
  const stream = useActorRef(sessionStreamMachine, { input: { sessionId, subscribe: subscribeSession, report: reportEvent } })
  const streamed = useSelector(stream, (snapshot) => snapshot.context.view.state)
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
    <button
      type="button"
      className="node node--session"
      style={style}
      aria-expanded={false}
      aria-label={`${title}, ${label}`}
      data-node-id={nodeId}
      data-session-id={sessionId}
      data-run={state === 'running' ? 'running' : 'idle'}
      data-selected={selected || undefined}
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
  )
}
