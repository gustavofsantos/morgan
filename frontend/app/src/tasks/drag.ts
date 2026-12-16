import { useRef } from 'react'

import type { Over, TaskboardEvent } from './types'

/**
 * Dragging a card with the pointer, not with the browser's drag and drop: the app's WebView keeps that for
 * files dropped from the computer, so a card dragged that way never lands. The press captures the pointer,
 * and the card follows it once it has gone `SLOP` px, so a click still opens the card.
 */

export const SLOP = 4

export interface Point { x: number; y: number }

export const moved = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y) > SLOP

const cardOf = (element: Element) => element.closest('.task-wrap[data-card]')

const below = (card: Element, y: number) => {
  const box = card.getBoundingClientRect()
  return y <= box.top + box.height / 2
}

/**
 * Over a column but on no card (a gap, the space below the cards, or the place the dragged card left, which
 * is empty while it follows the pointer): before the first card whose middle is below the pointer, or after
 * the last one.
 */
function placeIn(column: Element, y: number, dragging: string): Over {
  const id = column.getAttribute('data-column') ?? ''
  const cards = [...column.querySelectorAll('.task-wrap[data-card]')].filter((card) => card.getAttribute('data-card') !== dragging)
  const next = cards.find((card) => below(card, y))
  const last = cards.at(-1)
  if (next != null) return { column: id, card: next.getAttribute('data-card'), after: false }
  return { column: id, card: last?.getAttribute('data-card') ?? null, after: last != null }
}

/**
 * Where the dragged card would land, from what lies under the pointer (top first): the column there, and the
 * card there, before it or after it by which half of it the pointer is on. The dragged card itself, which
 * follows the pointer, does not count.
 */
export function dropAt(elements: readonly Element[], y: number, dragging: string): Over | null {
  const top = elements.find((element) => cardOf(element)?.getAttribute('data-card') !== dragging)
  const column = top?.closest('[data-column]')
  if (top == null || column == null) return null
  const card = cardOf(top)
  if (card == null) return placeIn(column, y, dragging)
  return { column: column.getAttribute('data-column') ?? '', card: card.getAttribute('data-card'), after: !below(card, y) }
}

const at = (event: React.PointerEvent) => ({ x: event.clientX, y: event.clientY })

/** What lies under a point; empty where the page cannot tell (jsdom). */
const under = (point: Point) => document.elementsFromPoint?.(point.x, point.y) ?? []

/** Keeps the moves coming while the pointer leaves the card; a pointer that is already gone has none. */
function capture(event: React.PointerEvent<HTMLElement>) {
  try {
    event.currentTarget.setPointerCapture?.(event.pointerId)
  } catch {
    // Nothing to capture.
  }
}

interface Press { start: Point; dragging: boolean }

/** The pointer handlers of a card. `onStart` runs once, when the press becomes a drag. */
export function useCardDrag(id: string, send: (event: TaskboardEvent) => void, onStart: () => void) {
  const press = useRef<Press | null>(null)
  // A drag ends in a click on the card it let go of; that click does not open it.
  const dragged = useRef(false)
  const stop = () => {
    const was = press.current?.dragging === true
    press.current = null
    return was
  }
  return {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      dragged.current = false
      if (event.button !== 0 || event.ctrlKey) return
      press.current = { start: at(event), dragging: false }
      capture(event)
    },
    onPointerMove: (event: React.PointerEvent) => {
      const now = press.current
      const point = at(event)
      if (now == null || (!now.dragging && !moved(now.start, point))) return
      if (!now.dragging) {
        now.dragging = true
        send({ type: 'drag', id })
        onStart()
      }
      send({ type: 'dragOver', over: dropAt(under(point), point.y, id), offset: { x: point.x - now.start.x, y: point.y - now.start.y } })
    },
    onPointerUp: () => {
      if (!stop()) return
      dragged.current = true
      send({ type: 'drop' })
    },
    onPointerCancel: () => {
      if (stop()) send({ type: 'dragEnd' })
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Escape' && stop()) send({ type: 'dragEnd' })
    },
    onClick: (event: React.MouseEvent) => {
      if (dragged.current || event.ctrlKey) {
        dragged.current = false
        return
      }
      send({ type: 'openCard', id })
    },
  }
}
