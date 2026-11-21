// Keeps a transcript pinned to its bottom only while the reader is at the bottom. Reading earlier
// messages while the agent streams is never interrupted; scrolling back down pins again.
//
// The machine watches the scroller and its content: a scroll updates `pinned`; growth of the content
// (new text, new messages) moves the scroller to the bottom when pinned.
import { assign, fromCallback, setup } from 'xstate'

/** Within this many pixels of the end counts as at the bottom (sub-pixel rounding, fractional zoom). */
export const BOTTOM_SLACK = 24

export const atBottom = (el: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>) => el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK

type Context = { scroller: HTMLElement | null; pinned: boolean }
type Events = { type: 'ATTACH'; scroller: HTMLElement } | { type: 'DETACH' } | { type: 'SCROLLED'; pinned: boolean }

export const transcriptScrollMachine = setup({
  types: { context: {} as Context, events: {} as Events },
  actors: {
    watch: fromCallback<Events, { scroller: HTMLElement | null; pinned: () => boolean }>(({ input, sendBack }) => {
      const scroller = input.scroller
      if (!scroller) return undefined
      const onScroll = () => sendBack({ type: 'SCROLLED', pinned: atBottom(scroller) })
      scroller.addEventListener('scroll', onScroll, { passive: true })
      // The first child is the content wrapper; its size changes whenever the transcript grows.
      const content = scroller.firstElementChild
      const observer = typeof ResizeObserver === 'undefined' || !content ? null : new ResizeObserver(() => {
        if (input.pinned()) scroller.scrollTop = scroller.scrollHeight
      })
      if (content) observer?.observe(content)
      scroller.scrollTop = scroller.scrollHeight
      return () => {
        scroller.removeEventListener('scroll', onScroll)
        observer?.disconnect()
      }
    }),
  },
}).createMachine({
  id: 'transcriptScroll',
  context: { scroller: null, pinned: true },
  initial: 'detached',
  states: {
    detached: { on: { ATTACH: { target: 'attached', actions: assign(({ event }) => ({ scroller: event.scroller, pinned: true })) } } },
    attached: {
      invoke: { src: 'watch', input: ({ context, self }) => ({ scroller: context.scroller, pinned: () => self.getSnapshot().context.pinned }) },
      on: {
        SCROLLED: { actions: assign({ pinned: ({ event }) => event.pinned }) },
        DETACH: { target: 'detached', actions: assign({ scroller: null }) },
      },
    },
  },
})
