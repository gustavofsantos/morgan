// One orb's canvas: starts as the CSS orb, loads the shared WebGL scene when it is attached, and
// draws into the canvas while it lives. If the scene cannot load, the CSS orb stays.
//
//   idle ─ATTACH→ loading ─(scene ready)→ live ─DETACH→ idle
//                    └─(no WebGL, load failed)→ failed ─DETACH→ idle
//
// React puts the run state on the node. The machine observes that attribute to drive motion.
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import type { OrbHub } from './orbHub'

type Context = { hub: OrbHub; canvas: HTMLCanvasElement | null }
type Events = { type: 'ATTACH'; canvas: HTMLCanvasElement } | { type: 'DETACH' }

export const orbMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as { hub: OrbHub } },
  actors: {
    load: fromPromise<void, { hub: OrbHub }>(({ input }) => input.hub.ready()),
    draw: fromCallback<{ type: 'UNUSED' }, Context>(({ input }) => {
      const canvas = input.canvas
      if (!canvas) return undefined
      const node = canvas.closest<HTMLElement>('.node--session')
      const handle = input.hub.register(canvas, () => node?.dataset['run'] === 'running')
      const observer = new MutationObserver(() => handle.refresh())
      if (node) observer.observe(node, { attributes: true, attributeFilter: ['data-run'] })
      return () => {
        observer.disconnect()
        handle.dispose()
      }
    }),
  },
}).createMachine({
  id: 'orb',
  context: ({ input }) => ({ hub: input.hub, canvas: null }),
  initial: 'idle',
  states: {
    idle: { on: { ATTACH: { target: 'loading', actions: assign(({ event }) => ({ canvas: event.canvas })) } } },
    loading: {
      invoke: { src: 'load', input: ({ context }) => ({ hub: context.hub }), onDone: 'live', onError: 'failed' },
      on: { DETACH: { target: 'idle', actions: assign({ canvas: null }) } },
    },
    live: {
      invoke: { src: 'draw', input: ({ context }) => context },
      on: { DETACH: { target: 'idle', actions: assign({ canvas: null }) } },
    },
    failed: { on: { DETACH: { target: 'idle', actions: assign({ canvas: null }) } } },
  },
})
