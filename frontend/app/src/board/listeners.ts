import { isTyping, scrollsNote, wheelDelta } from './dom'
import { keyDown, keyUp } from './keys'
import type { WhiteboardContext, WhiteboardEvent } from './types'

/** What the listeners need of the board's actor. */
export interface BoardActor {
  send: (event: WhiteboardEvent) => void
  getSnapshot: () => { context: WhiteboardContext }
}

/** Space and Enter on a focused button press the button. */
const pressesButton = (event: KeyboardEvent) =>
  event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter')

function keys(actor: BoardActor) {
  const down = (event: KeyboardEvent) => {
    if (isTyping(event.target) || pressesButton(event)) return
    const meta = event.metaKey || event.ctrlKey
    const next = keyDown({ key: event.key, meta, shift: event.shiftKey, repeat: event.repeat })
    if (next == null) return
    event.preventDefault()
    actor.send(next)
  }
  const up = (event: KeyboardEvent) => {
    const next = keyUp(event)
    if (next != null) actor.send(next)
  }
  return { down, up }
}

/** The selected note's text, when the clipboard should take it rather than the page's selection. */
function selectedText(actor: BoardActor, event: ClipboardEvent): string | null {
  if (isTyping(event.target) || (globalThis.getSelection?.()?.toString() ?? '') !== '') return null
  const { selected, notes, draft } = actor.getSnapshot().context
  if (draft != null || selected?.kind !== 'note') return null
  return notes[selected.id]?.text ?? null
}

function clipboard(actor: BoardActor) {
  const copy = (event: ClipboardEvent, cut: boolean) => {
    const text = selectedText(actor, event)
    if (text == null) return
    event.clipboardData?.setData('text/plain', text)
    event.preventDefault()
    actor.send({ type: 'copy' })
    if (cut) actor.send({ type: 'remove' })
  }
  const paste = (event: ClipboardEvent) => {
    if (isTyping(event.target)) return
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (text.trim() === '') return
    event.preventDefault()
    actor.send({ type: 'paste', text })
  }
  return { copy: (event: ClipboardEvent) => copy(event, false), cut: (event: ClipboardEvent) => copy(event, true), paste }
}

function wheel(actor: BoardActor) {
  return (event: WheelEvent) => {
    const zoom = event.ctrlKey || event.metaKey
    if (scrollsNote(event.target, zoom)) return
    event.preventDefault()
    const delta = wheelDelta(event)
    actor.send({ type: 'wheel', at: { x: event.clientX, y: event.clientY }, dx: delta.x, dy: delta.y, zoom })
  }
}

/**
 * Keys and the clipboard are heard on the window, the wheel on the board (not passive, so a pinch
 * zooms the board and not the page). Returns the cleanup for a ref callback.
 */
export function listen(element: HTMLElement, actor: BoardActor): () => void {
  const key = keys(actor)
  const clip = clipboard(actor)
  const onWheel = wheel(actor)
  const pairs: [EventTarget, string, EventListener][] = [
    [globalThis, 'keydown', key.down as EventListener],
    [globalThis, 'keyup', key.up as EventListener],
    [globalThis, 'copy', clip.copy as EventListener],
    [globalThis, 'cut', clip.cut as EventListener],
    [globalThis, 'paste', clip.paste as EventListener],
  ]
  for (const [target, name, handler] of pairs) target.addEventListener(name, handler)
  element.addEventListener('wheel', onWheel, { passive: false })
  return () => {
    for (const [target, name, handler] of pairs) target.removeEventListener(name, handler)
    element.removeEventListener('wheel', onWheel)
  }
}
