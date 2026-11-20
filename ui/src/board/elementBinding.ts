// Ties side effects (DOM listeners, subscriptions) to an element's lifetime without
// useEffect. A ref callback sends ATTACH/DETACH; while attached, the machine runs the
// `bind` actor, and stopping that actor runs the cleanup `bind` returned.
import { useActorRef } from '@xstate/react'
import { useCallback, type RefCallback } from 'react'
import { assign, fromCallback, setup } from 'xstate'

export type Bind = (element: HTMLElement) => () => void
type Context = { bind: Bind; element: HTMLElement | null }
type Events = { type: 'ATTACH'; element: HTMLElement } | { type: 'DETACH' }

export const elementBindingMachine = setup({
  types: {
    context: {} as Context,
    events: {} as Events,
    input: {} as { bind: Bind },
  },
  actors: {
    bind: fromCallback<{ type: 'UNUSED' }, Context>(({ input }) => input.element ? input.bind(input.element) : undefined),
  },
}).createMachine({
  id: 'elementBinding',
  context: ({ input }) => ({ bind: input.bind, element: null }),
  initial: 'detached',
  states: {
    detached: {
      on: { ATTACH: { target: 'attached', actions: assign(({ event }) => ({ element: event.element })) } },
    },
    attached: {
      on: {
        // A different element re-binds; the same one is a no-op.
        ATTACH: { target: 'attached', reenter: true, actions: assign(({ event }) => ({ element: event.element })) },
        DETACH: { target: 'detached', actions: assign({ element: null }) },
      },
      invoke: { src: 'bind', input: ({ context }) => context },
    },
  },
})

/** A ref callback that runs `bind` while the element is mounted. `bind` is read once, at mount. */
export function useElementBinding(bind: Bind): RefCallback<HTMLElement> {
  const actor = useActorRef(elementBindingMachine, { input: { bind } })
  return useCallback((element) => {
    if (!element) return
    actor.send({ type: 'ATTACH', element })
    return () => actor.send({ type: 'DETACH' })
  }, [actor])
}
