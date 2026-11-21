import type { CSSProperties } from 'react'
import type { SessionSummary } from './core'
import { runLabel } from './sessionSummaries'

type Props = {
  nodeId: string
  selected: boolean
  style: CSSProperties
  /** Absent until the first read of the session returns. */
  session: SessionSummary | undefined
}

/**
 * A session on the board: an 82 px orb, the session's name and its run status. The workspace it
 * opens arrives with the transcript, so the orb reports `aria-expanded="false"` until then.
 */
export function SessionOrb({ nodeId, selected, style, session }: Props) {
  const label = runLabel(session?.state)
  const title = session?.title ?? 'Session'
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
      <span className="agent-orb session-sphere" aria-hidden="true">
        <span className="agent-orb-body" />
      </span>
      <strong className="session-node__name">{title}</strong>
      <span className="session-node__status">
        <i className="session-node__dot" aria-hidden="true" />
        <span>{label}</span>
      </span>
    </button>
  )
}
