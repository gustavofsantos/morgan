import type { Point, WhiteboardEvent } from './types'

/** Where people type: the board's own keys and clipboard leave these alone. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT'
}

/** Controls that handle their own presses: buttons, text fields, the colour bar, a note being written, a stack of addenda. */
export function ownsPointer(target: Element): boolean {
  return target.closest('button, textarea, input, a, .color-bar, .addenda-stack, [data-draft]') != null
}

const idOf = (target: Element, attribute: string) => target.closest(`[${attribute}]`)?.getAttribute(attribute) ?? null

/** What a press on the board means, by what is under it. */
export function pressAt(target: Element, at: Point, button: number): WhiteboardEvent {
  const resize = idOf(target, 'data-resize')
  if (resize != null) return { type: 'pressResize', id: resize, at }
  const handle = idOf(target, 'data-handle')
  if (handle != null) return { type: 'pressHandle', id: handle, at }
  const line = idOf(target, 'data-line')
  if (line != null) return { type: 'pressLine', id: line }
  const frame = idOf(target, 'data-frame-move')
  if (frame != null && button === 0) return { type: 'pressFrame', id: frame, at }
  const note = idOf(target, 'data-note')
  if (note != null && button === 0) return { type: 'pressNote', id: note, at }
  return { type: 'pressEmpty', at, button }
}

export function doubleAt(target: Element, at: Point): WhiteboardEvent | null {
  if (ownsPointer(target) || target.closest('[data-line], [data-frame-move]') != null) return null
  const note = idOf(target, 'data-note')
  return note == null ? { type: 'doubleEmpty', at } : { type: 'doubleNote', id: note }
}

/** A wheel over a note whose text scrolls scrolls the note, unless it zooms. */
export function scrollsNote(target: EventTarget | null, zoom: boolean): boolean {
  if (zoom || !(target instanceof Element)) return false
  const scroller = target.closest('.note-scroll')
  return scroller != null && scroller.scrollHeight > scroller.clientHeight
}

/** Pixels per wheel unit: pixels, lines, pages. */
const UNITS = [1, 16, 800]

/** Pixels from a wheel event, whatever unit the device reports in. */
export function wheelDelta(event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>): Point {
  const unit = UNITS[event.deltaMode] ?? 1
  return { x: event.deltaX * unit, y: event.deltaY * unit }
}
