// The renderer mounted on a board element (#151): component roots in the overlay, the canvases, the
// pointer, and clicks on connections drawn on the canvas.
import { act, cleanup } from '@testing-library/react'
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { connectionsMachine } from '../connections'
import type { OpenBoard } from '../openBoard'
import { selectionMachine } from '../selection'
import { viewportMachine } from '../viewport'
import { testBoard } from '../../test/openBoard'
import { createBoardRenderer } from './boardRenderer'

vi.mock('../automerge', () => import('../../test/automergeMock'))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => true,
  Channel: class { onmessage: (message: unknown) => void = () => {} },
}))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

/** Twelve post-its in a row and a connection between the first two: Maya's launch tasks. */
function launchBoard(): OpenBoard {
  const records: Record<string, Record<string, unknown>> = {}
  for (let i = 0; i < 12; i++) {
    records[`n${i}`] = { type: 'node', kind: 'postit', content_id: `c${i}`, x: i * 200, y: 0, w: 180, h: 150, mode: 'minimized', z: `a${i}` }
  }
  records.e1 = { type: 'connector', from: { id: 'n0' }, to: { id: 'n1' }, label: '' }
  return testBoard({ title: 'Summer sale launch', records })
}

function recordingContext() {
  const calls: string[] = []
  const target: Record<string, unknown> = { canvas: { width: 1280, height: 800 } }
  const ctx = new Proxy(target, {
    get: (object, key: string) => (key in object ? object[key] : (..._args: unknown[]) => void calls.push(key)),
    set: (object, key: string, value) => {
      object[key] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

function host(width: number) {
  const element = document.createElement('main')
  element.innerHTML = '<div class="board__world"></div>'
  Object.defineProperty(element, 'clientWidth', { value: width })
  Object.defineProperty(element, 'clientHeight', { value: width ? 800 : 0 })
  element.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 800, width, height: 800, x: 0, y: 0, toJSON: () => ({}) })
  document.body.append(element)
  return element
}

function setup(width: number, scale: number) {
  const actor = createActor(viewportMachine, { input: { view: { x: 0, y: 0, scale } } }).start()
  const selection = createActor(selectionMachine).start()
  const connections = createActor(connectionsMachine).start()
  const board = launchBoard()
  const element = host(width)
  const selectEdge = vi.fn()
  const renderer = createBoardRenderer({ actor, selection, connections, board })
  let stop = () => undefined as void
  act(() => { stop = renderer.mount(element, { selectEdge, locator: { boardId: board.id, locate: () => undefined } }) })
  return { actor, selection, connections, board, element, selectEdge, stop }
}

const mounted = (element: HTMLElement) => element.querySelectorAll('.board__component [data-node-id]').length

describe('the board renderer', () => {
  it('mounts every component at once, each in its own root, while the board has no size', async () => {
    const { element, stop } = setup(0, 1)
    await act(async () => undefined)
    expect(mounted(element)).toBe(12)
    expect(element.querySelectorAll('.board__component')).toHaveLength(12)
    act(() => stop())
    await act(async () => undefined)
    expect(element.querySelector('.board__overlay')).toBeNull()
  })

  it('draws previews zoomed out, then mounts the nearby components a few per frame when zoomed in', async () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    let clock = 1000
    const run = (later = 0) => {
      clock += later
      act(() => { frames.splice(0).forEach((callback) => callback(clock)) })
    }
    // Asks the renderer for another frame (it repaints on resize).
    const nudge = () => window.dispatchEvent(new Event('resize'))
    const { ctx, calls } = recordingContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
    const { actor, element, stop } = setup(1280, 0.2)
    run()
    expect(element.hasAttribute('data-overview')).toBe(true)
    expect(mounted(element)).toBe(0)
    expect(calls.filter((call) => call === 'roundRect').length).toBeGreaterThanOrEqual(12)
    expect(element.querySelectorAll('canvas.board__canvas')).toHaveLength(2)

    act(() => actor.send({ type: 'SET_VIEW', view: { x: 0, y: 0, scale: 1 } }))
    run()
    await act(async () => undefined)
    expect(element.hasAttribute('data-overview')).toBe(false)
    expect(mounted(element)).toBe(0) // the view just moved: previews only
    nudge()
    run(200)
    await act(async () => undefined)
    expect(mounted(element)).toBe(2) // settled: one frame's budget
    for (let i = 0; i < 6; i++) run(16)
    await act(async () => undefined)
    // The viewport (1280 px) plus half of it on each side reaches x 1920: notes 0 to 9, not 10 and 11.
    expect(mounted(element)).toBe(10)
    act(() => stop())
    expect(element.querySelector('canvas')).toBeNull()
  })

  it('selects a connection drawn on the canvas on click, and edits it on double-click', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(recordingContext().ctx)
    const { element, selectEdge, actor, stop } = setup(1280, 1)
    // The line runs between the first two notes, at y 75, from x 180 to x 200.
    const at = { clientX: 190, clientY: 75, bubbles: true }
    element.dispatchEvent(new PointerEvent('pointermove', at))
    element.dispatchEvent(new MouseEvent('click', at))
    expect(selectEdge).toHaveBeenLastCalledWith('e1', false)
    element.dispatchEvent(new MouseEvent('dblclick', at))
    expect(selectEdge).toHaveBeenLastCalledWith('e1', true)
    element.dispatchEvent(new MouseEvent('click', { clientX: 190, clientY: 600, bubbles: true }))
    expect(selectEdge).toHaveBeenCalledTimes(2)
    act(() => actor.send({ type: 'SELECT_TOOL', tool: 'postit' }))
    element.dispatchEvent(new MouseEvent('click', at))
    expect(selectEdge).toHaveBeenCalledTimes(2) // only the pointer tool selects connections
    element.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }))
    act(() => stop())
  })
})
