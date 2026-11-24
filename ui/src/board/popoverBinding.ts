// The DOM side of a note's comment popover: it follows its note while the board pans and zooms, and
// Escape steps back through it. A frame loop, only while the popover is open.
import type { ActorRefFrom } from 'xstate'
import { popoverPosition } from './popoverPlace'
import { hasOpenCard, type threadCardsMachine } from './threadCards'
import type { ThreadDraft } from './threads'

type Options = { nodeId: string; actor: ActorRefFrom<typeof threadCardsMachine>; initial: ThreadDraft | null; close: () => void }

function place(popover: HTMLElement, nodeId: string) {
  const node = document.querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`)
  const { width, height } = popover.getBoundingClientRect()
  const { left, top } = popoverPosition(node?.getBoundingClientRect() ?? null, { width, height }, { width: window.innerWidth, height: window.innerHeight })
  popover.style.left = `${left}px`
  popover.style.top = `${top}px`
}

export function bindPopover(popover: HTMLElement, { nodeId, actor, initial, close }: Options): () => void {
  let frame = 0
  const follow = () => { place(popover, nodeId); frame = requestAnimationFrame(follow) }
  // One step back per Escape: the draft, then the open thread, then the popover itself.
  const onEscape = () => (hasOpenCard(actor.getSnapshot().context) ? actor.send({ type: 'ESCAPE' }) : close())
  window.addEventListener('morgan-comment-escape', onEscape)
  if (initial) actor.send({ type: 'DRAFT', draft: initial })
  follow()
  return () => { cancelAnimationFrame(frame); window.removeEventListener('morgan-comment-escape', onEscape) }
}
