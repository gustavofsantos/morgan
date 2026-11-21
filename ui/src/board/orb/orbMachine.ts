// One orb's canvas: starts as the CSS orb, loads the shared WebGL scene when it is attached, and
// draws into the canvas while it lives. If the scene cannot load, the CSS orb stays.
//
//   idle ─ATTACH→ loading ─(scene ready)→ live ─DETACH→ idle
//                    └─(no WebGL, load failed)→ failed ─DETACH→ idle
//
// What the orb looks like (running, selected, colours) is read from the DOM, which React already
// renders from the board, so the machine watches the node's attributes instead of taking props.
import { assign, fromCallback, fromPromise, setup } from 'xstate'
import type { OrbHub, OrbView } from './orbHub'

type Context = { hub: OrbHub; canvas: HTMLCanvasElement | null }
type Events = { type: 'ATTACH'; canvas: HTMLCanvasElement } | { type: 'DETACH' }

/** Reads an orb's look from its node button and the orb element's custom properties. */
export function readOrbView(canvas: HTMLCanvasElement): OrbView {
  const node = canvas.closest<HTMLElement>('.node--session')
  const style = getComputedStyle(canvas.parentElement ?? canvas)
  const color = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    running: node?.dataset['run'] === 'running',
    selected: node?.hasAttribute('data-selected') ?? false,
    ink: color('--orb-ink', '#52525b'),
    surface: color('--orb-surface', '#ffffff'),
    wash: color('--orb-wash', '#f5f7fe'),
  }
}

export const orbMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as { hub: OrbHub } },
  actors: {
    load: fromPromise<void, { hub: OrbHub }>(({ input }) => input.hub.ready()),
    draw: fromCallback<{ type: 'UNUSED' }, Context>(({ input }) => {
      const canvas = input.canvas
      if (!canvas) return undefined
      const handle = input.hub.register(canvas, () => readOrbView(canvas))
      // The node button carries `data-run` and `data-selected`; either changing redraws the orb.
      const node = canvas.closest('.node--session')
      const observer = new MutationObserver(() => handle.refresh())
      if (node) observer.observe(node, { attributes: true, attributeFilter: ['data-run', 'data-selected'] })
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
