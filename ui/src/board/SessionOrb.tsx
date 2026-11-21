import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, type CSSProperties } from 'react'
import type { SessionSummary } from './core'
import { orbHub } from './orb/orbEnvironment'
import { orbMachine } from './orb/orbMachine'
import { runLabel } from './sessionSummaries'

type Props = {
  nodeId: string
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
export function SessionOrb({ nodeId, selected, style, session }: Props) {
  const label = runLabel(session?.state)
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
      data-run={session?.state === 'running' ? 'running' : 'idle'}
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
