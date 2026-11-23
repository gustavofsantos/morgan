// A session: the orb (SessionOrb.tsx) for the session its node points at.
import { SessionOrb } from '../SessionOrb'
import type { ComponentViewProps } from './viewProps'

export function SessionNode({ node, selected, session, style }: ComponentViewProps) {
  return <SessionOrb nodeId={node.id} sessionId={node.contentId} selected={selected} style={style} session={session} />
}
