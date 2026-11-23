// What connector chrome the upper canvas shows (#156), as a pure rule: the selected connector's grips
// with the Pointer, the anchor dots of the item the pointer is near (Pointer and Connection tools,
// when no other gesture is under way), and while an end is dragged, the dots of the item it would
// bind to with that side lit.
import type { Drag } from '../connections'
import type { ConnectorChrome } from '../render/paintConnectorChrome'
import { bendGrip } from '../render/connectorHit'
import type { Tool } from '../viewport'
import type { Box, BoxOf } from './ends'
import type { ConnectorLayout } from './layout'
import { isBound } from './spec'

export type ChromeFacts = {
  tool: Tool
  drag: Drag | null
  selectedId: string | null
  /** The frame's layouts, the drag applied. */
  layouts: readonly ConnectorLayout[]
  hoverItem: { id: string; box: Box } | null
  boxOf: BoxOf
  /** Another gesture (a move, a resize, a marquee) is under way. */
  busy: boolean
}

const showsAnchors = (tool: Tool) => tool === 'pointer' || tool === 'connection'

function dropDots(drag: Drag, boxOf: BoxOf): ConnectorChrome['dots'] {
  if (drag.kind !== 'new' && drag.kind !== 'end') return null
  const end = drag.kind === 'new' ? drag.to : drag.end
  const box = drag.target ? boxOf(drag.target) : undefined
  if (!box) return null
  const lit = isBound(end) && typeof end.anchor === 'string' && end.anchor !== 'center' ? end.anchor : null
  return { box, lit }
}

function grips(facts: ChromeFacts): ConnectorChrome['grips'] {
  if (facts.tool !== 'pointer' || !facts.selectedId) return null
  const layout = facts.layouts.find((candidate) => candidate.connection.id === facts.selectedId)
  return layout ? { ends: [layout.ends.from.point, layout.ends.to.point], bend: bendGrip(layout) } : null
}

export function connectorChrome(facts: ChromeFacts): ConnectorChrome {
  if (facts.drag) return { grips: facts.drag.kind === 'new' ? null : grips(facts), dots: dropDots(facts.drag, facts.boxOf) }
  const hover = showsAnchors(facts.tool) && !facts.busy && facts.hoverItem
  return { grips: grips(facts), dots: hover ? { box: hover.box, lit: null } : null }
}
