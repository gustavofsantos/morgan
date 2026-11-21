import { useActorRef, useSelector } from '@xstate/react'
import { assign, setup } from 'xstate'
import { useElementBinding } from './elementBinding'
import type { Anchor, ThreadContext } from './threads'

type Selection = { x: number; y: number; anchor: Anchor; context: ThreadContext }
const bubbleMachine = setup({ types: { context: {} as { selection: Selection | null }, events: {} as { type: 'SET'; selection: Selection | null } } }).createMachine({
  context: { selection: null }, on: { SET: { actions: assign(({ event }) => ({ selection: event.selection })) } },
})

export function CommentBubble({ contentId, title }: { contentId: string; title: string }) {
  const actor = useActorRef(bubbleMachine)
  const selection = useSelector(actor, ({ context }) => context.selection)
  const bind = useElementBinding(() => {
    const capture = () => {
      const selection = window.getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null
      const start = range?.startContainer.parentElement?.closest<HTMLElement>('[data-block-id]')
      const end = range?.endContainer.parentElement?.closest<HTMLElement>('[data-block-id]')
      const quote = selection?.toString().trim()
      if (!range || !start || start !== end || !quote || !start.closest('.focus-panel .ProseMirror') || !start.dataset.blockId || document.querySelector('[data-comment-selecting]')) {
        actor.send({ type: 'SET', selection: null })
        return null
      }
      const rect = range.getBoundingClientRect()
      const captured = { x: rect.left + rect.width / 2, y: rect.top - 40, anchor: { document: contentId, block: start.dataset.blockId, quote }, context: { label: 'Text', location: title, excerpt: start.textContent ?? quote } }
      actor.send({ type: 'SET', selection: captured })
      return captured
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'm' || !event.altKey || !(event.metaKey || event.ctrlKey)) return
      const selected = capture()
      if (!selected) return
      event.preventDefault()
      event.stopImmediatePropagation()
      window.dispatchEvent(new CustomEvent('morgan-comment-compose', { detail: selected }))
      actor.send({ type: 'SET', selection: null })
    }
    document.addEventListener('mouseup', capture)
    window.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('mouseup', capture); window.removeEventListener('keydown', onKey, true) }
  })
  return <span ref={bind}>{selection && <button type="button" className="comment-bubble" style={{ left: selection.x, top: selection.y }} onMouseDown={(event) => event.preventDefault()} onClick={() => { window.dispatchEvent(new CustomEvent('morgan-comment-compose', { detail: selection })); actor.send({ type: 'SET', selection: null }) }}>Comment ⌘⌥M</button>}</span>
}
