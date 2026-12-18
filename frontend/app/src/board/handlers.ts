import { useCallback, useState } from 'react'
import type { ActorRefFrom } from 'xstate'

import { doubleAt, ownsPointer, pressAt } from './dom'
import { listen } from './listeners'
import type { whiteboardMachine } from './machine'
import { createMeasurer } from './measure'

export type WhiteboardActor = ActorRefFrom<typeof whiteboardMachine>

const at = (event: React.PointerEvent | React.MouseEvent) => ({ x: event.clientX, y: event.clientY })

export function useHandlers(actor: WhiteboardActor) {
  const [measurer] = useState(() => createMeasurer({
    heights: (heights) => actor.send({ type: 'measured', heights }),
    viewport: (size) => actor.send({ type: 'resized', size }),
  }))
  const viewport = useCallback((element: HTMLElement | null) => {
    if (element == null) return undefined
    const stopListening = listen(element, actor)
    const stopMeasuring = measurer.viewport(element)
    return () => {
      stopListening()
      stopMeasuring?.()
    }
  }, [actor, measurer])
  const onType = useCallback((text: string) => actor.send({ type: 'type', text }), [actor])
  const onFinish = useCallback((below?: boolean) => actor.send({ type: below === true ? 'below' : 'finish' }), [actor])
  return { measure: measurer.note, viewport, onType, onFinish }
}

/** Keeps the moves coming while the pointer leaves the window; a pointer that is already gone has none. */
function capture(event: React.PointerEvent<HTMLDivElement>) {
  try {
    event.currentTarget.setPointerCapture(event.pointerId)
  } catch {
    // Nothing to capture.
  }
}

export function pointer(actor: WhiteboardActor) {
  return {
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as Element
      if (ownsPointer(target) || event.button > 1) return
      capture(event)
      actor.send(pressAt(target, at(event), event.button))
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (actor.getSnapshot().context.gesture != null) actor.send({ type: 'move', at: at(event), free: event.altKey })
    },
    onPointerUp: (event: React.PointerEvent) => actor.send({ type: 'release', at: at(event) }),
    onPointerCancel: (event: React.PointerEvent) => actor.send({ type: 'release', at: at(event) }),
    onDoubleClick: (event: React.MouseEvent) => {
      // The press captured the pointer, so the event names the wall: ask what is under the pointer.
      const under = document.elementFromPoint?.(event.clientX, event.clientY) ?? (event.target as Element)
      const next = doubleAt(under, at(event))
      if (next != null) actor.send(next)
    },
  }
}

