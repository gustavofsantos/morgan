import type { Corner, Point, WhiteboardEvent } from './types'

/** Where people type: the board's own keys and clipboard leave these alone. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT'
}

/** Controls that handle their own presses: buttons, text fields, the colour bar, a note being written, a stack of addenda. */
export function ownsPointer(target: Element): boolean {
  return target.closest('button, textarea, input, a, .color-bar, .zoom-control, .addenda-stack, [data-draft]') != null
}

const idOf = (target: Element, attribute: string) => target.closest(`[${attribute}]`)?.getAttribute(attribute) ?? null

const CORNERS: readonly Corner[] = ['nw', 'ne', 'sw', 'se']

/** The corner a resize handle sits on (its data-corner), south-east by default. */
function cornerOf(target: Element): Corner {
  const corner = target.closest('[data-corner]')?.getAttribute('data-corner')
  return CORNERS.find((each) => each === corner) ?? 'se'
}

/** What a press on the board means, by what is under it. */
export function pressAt(target: Element, at: Point, button: number): WhiteboardEvent {
  const resize = idOf(target, 'data-resize')
  if (resize != null) return { type: 'pressResize', id: resize, at, corner: cornerOf(target) }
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

/** The gap kept between the menu and a frame placed beside it: the menu's own margin from the window's edge. */
const MENU_MARGIN = 24

/**
 * How much of the board's left side the open menu hides, in screen pixels, with the menu's margin past
 * it; 0 when the menu is closed. A new diagram is centred on the rest, so its title is not under the menu.
 */
export function coveredByMenu(root: ParentNode = document): number {
  const menu = root.querySelector('nav.sidebar')
  const board = root.querySelector('.board')
  if (menu == null || board == null) return 0
  return Math.max(0, menu.getBoundingClientRect().right + MENU_MARGIN - board.getBoundingClientRect().left)
}
