import { createActor } from 'xstate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { atBottom, BOTTOM_SLACK, transcriptScrollMachine } from './transcriptScroll'

describe('atBottom', () => {
  it('is true at the end, within the slack, and false above it', () => {
    expect(atBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true)
    expect(atBottom({ scrollHeight: 1000, scrollTop: 600 - BOTTOM_SLACK, clientHeight: 400 })).toBe(true)
    expect(atBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 })).toBe(false)
  })
})

class FakeObserver {
  static last: FakeObserver | undefined
  callback: () => void
  constructor(callback: () => void) {
    this.callback = callback
    FakeObserver.last = this
  }
  observe = vi.fn()
  disconnect = vi.fn()
}

afterEach(() => {
  vi.unstubAllGlobals()
  FakeObserver.last = undefined
})

function scroller(height: { scrollHeight: number; clientHeight: number }) {
  const el = document.createElement('div')
  el.appendChild(document.createElement('div'))
  let top = 0
  Object.defineProperty(el, 'scrollHeight', { get: () => height.scrollHeight })
  Object.defineProperty(el, 'clientHeight', { get: () => height.clientHeight })
  Object.defineProperty(el, 'scrollTop', { get: () => top, set: (value: number) => { top = value } })
  return el
}

describe('transcript scroll', () => {
  it('follows the end while the reader is at the bottom, and stops when they scroll up', () => {
    vi.stubGlobal('ResizeObserver', FakeObserver)
    const size = { scrollHeight: 1000, clientHeight: 400 }
    const el = scroller(size)
    const actor = createActor(transcriptScrollMachine).start()
    actor.send({ type: 'ATTACH', scroller: el })
    expect(el.scrollTop).toBe(1000)

    size.scrollHeight = 1200 // new text arrived
    FakeObserver.last?.callback()
    expect(el.scrollTop).toBe(1200)

    el.scrollTop = 300 // the reader scrolls up
    el.dispatchEvent(new Event('scroll'))
    expect(actor.getSnapshot().context.pinned).toBe(false)
    size.scrollHeight = 1500
    FakeObserver.last?.callback()
    expect(el.scrollTop).toBe(300)

    el.scrollTop = 1100 // and back down
    el.dispatchEvent(new Event('scroll'))
    expect(actor.getSnapshot().context.pinned).toBe(true)
    size.scrollHeight = 1600
    FakeObserver.last?.callback()
    expect(el.scrollTop).toBe(1600)
  })

  it('stops watching when the scroller goes away', () => {
    vi.stubGlobal('ResizeObserver', FakeObserver)
    const actor = createActor(transcriptScrollMachine).start()
    actor.send({ type: 'ATTACH', scroller: scroller({ scrollHeight: 10, clientHeight: 10 }) })
    actor.send({ type: 'DETACH' })
    expect(FakeObserver.last?.disconnect).toHaveBeenCalled()
    expect(actor.getSnapshot().value).toBe('detached')
  })
})
