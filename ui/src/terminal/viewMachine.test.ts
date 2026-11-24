import { createActor, type ActorRefFrom } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { Grid } from './core'
import { fakeTerminalCore, output, snapshot, text, type FakeTerminal, type FakeTerminalOptions } from './fakeCore'
import { createZoomStore, type ZoomStore } from './zoom'
import { terminalViewMachine, type LoadSurface } from './viewMachine'
import type { Surface } from './xtermSurface'

type FakeSurface = Surface & { written: string[]; resizes: Grid[]; fonts: number[]; focused: boolean[]; resets: number; disposed: boolean }

function fakeSurface(): FakeSurface {
  const surface: FakeSurface = {
    written: [], resizes: [], fonts: [], focused: [], resets: 0, disposed: false,
    write: (bytes, done) => { surface.written.push(new TextDecoder().decode(bytes)); done?.() },
    reset: () => { surface.resets++ },
    resize: (grid) => { surface.resizes.push(grid) },
    setFontSize: (px) => { surface.fonts.push(px) },
    // Like a real font: a cell grows with it.
    cell: () => ({ w: (8 * (surface.fonts.at(-1) ?? 13)) / 13, h: (16 * (surface.fonts.at(-1) ?? 13)) / 13 }),
    focus: () => { surface.focused.push(true) },
    blur: () => { surface.focused.push(false) },
    dispose: () => { surface.disposed = true },
  }
  return surface
}

const BOX = { w: 656, h: 424 }
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

async function mounted(options: FakeTerminalOptions = {}, zoom: ZoomStore = createZoomStore()) {
  const core = fakeTerminalCore(options)
  const surface = fakeSurface()
  const handlers: { current?: Parameters<LoadSurface>[1] } = {}
  const loadSurface: LoadSurface = (_request, given) => { handlers.current = given; return Promise.resolve(surface) }
  const onLeave = vi.fn()
  const actor = createActor(terminalViewMachine, { input: { id: 'terminal-1', core, zoom, loadSurface, onLeave } })
  actor.start()
  const element = document.createElement('div')
  const props = (box = BOX, entered = false) => actor.send({ type: 'PROPS', element, box, entered })
  props()
  await flush()
  return { actor, core, surface, props, handlers, onLeave, zoom }
}

const stateOf = (actor: ActorRefFrom<typeof terminalViewMachine>) => actor.getSnapshot().value

describe('the terminal view machine', () => {
  it('starts a terminal that never ran with the grid its node fits, then attaches', async () => {
    const { actor, core, surface } = await mounted({ frames: [output('$ ')] })
    expect(stateOf(actor)).toBe('attached')
    expect(core.starts).toEqual([{ cols: 80, rows: 24 }])
    expect(surface.resizes).toContainEqual({ cols: 80, rows: 24 })
    expect(surface.resets).toBe(1)
    expect(surface.written).toEqual(['', '$ '])
    // The output was written, so the core is told to read on.
    expect(core.acks).toEqual([1])
  })

  it('does not start a terminal that already runs, and tells the PTY when the node changed meanwhile', async () => {
    const { actor, core } = await mounted({ info: { state: 'running', cols: 80, rows: 24 } }, undefined)
    expect(stateOf(actor)).toBe('attached')
    expect(core.starts).toEqual([])
    expect(core.resizes).toEqual([])
    const wider = await mounted({ info: { state: 'running', cols: 60, rows: 20 } })
    expect(wider.core.starts).toEqual([])
    expect(wider.core.resizes).toEqual([{ cols: 80, rows: 24 }])
  })

  it('resizes the grid once when the node is resized, and never when only the zoom changes', async () => {
    const { core, surface, props, zoom } = await mounted()
    zoom.set({ scale: 2, settled: false })
    await flush()
    expect(surface.fonts).toEqual([13])
    zoom.set({ scale: 2, settled: true })
    await flush()
    expect(surface.fonts.at(-1)).toBe(26)
    expect(core.resizes).toEqual([])
    props({ w: 976, h: 616 })
    expect(core.resizes).toEqual([{ cols: 120, rows: 36 }])
    props({ w: 976, h: 616 }, true)
    expect(core.resizes).toHaveLength(1)
  })

  it('focuses the surface while it is entered and blurs it when it leaves', async () => {
    const { surface, props } = await mounted()
    props(BOX, true)
    props(BOX, true)
    props(BOX, false)
    expect(surface.focused).toEqual([true, false])
  })

  it('sends keys and pastes to the program', async () => {
    const { core, handlers } = await mounted()
    handlers.current?.data('ls\r', false)
    handlers.current?.data('\x1b[M !', true)
    expect(core.inputs).toEqual(['ls\r', '\x1b[M !'])
  })

  it('follows the title, counts bells, opens links through the core and hands back focus on leave', async () => {
    const { actor, core, handlers, onLeave } = await mounted()
    handlers.current?.title('claude')
    handlers.current?.bell()
    handlers.current?.link('https://example.com/docs')
    handlers.current?.leave()
    expect(actor.getSnapshot().context.title).toBe('claude')
    expect(actor.getSnapshot().context.bells).toBe(1)
    expect(core.links).toEqual(['https://example.com/docs'])
    expect(onLeave).toHaveBeenCalledOnce()
  })

  it('keeps the resize the core announces and follows the exit', async () => {
    const { actor, core, surface } = await mounted()
    core.push({ kind: 'resized', cols: 100, rows: 30 })
    expect(surface.resizes.at(-1)).toEqual({ cols: 100, rows: 30 })
    expect(actor.getSnapshot().context.grid).toEqual({ cols: 100, rows: 30 })
    core.push({ kind: 'exited', code: 3, signal: null })
    expect(stateOf(actor)).toBe('ended')
    expect(actor.getSnapshot().context.exit).toEqual({ code: 3, signal: null })
    core.push(snapshot('ignored'))
    handlersIgnoredAfterExit(core)
  })

  it('shows the saved screen of a terminal that ended before the view mounted', async () => {
    const { actor, surface, core } = await mounted({ info: { state: 'stopped_by_quit' }, screen: '$ pnpm test\r\n12 passed' })
    expect(stateOf(actor)).toBe('ended')
    expect(surface.written).toEqual(['$ pnpm test\r\n12 passed'])
    expect(actor.getSnapshot().context.noScreen).toBe(false)
    expect(actor.getSnapshot().context.exit).toBeNull()
    expect(core.starts).toEqual([])
  })

  it('says when a crash came before any screen was saved, and keeps the exit code a row recorded', async () => {
    const crashed = await mounted({ info: { state: 'stopped_by_quit' }, screen: null })
    expect(stateOf(crashed.actor)).toBe('ended')
    expect(crashed.actor.getSnapshot().context.noScreen).toBe(true)
    expect(crashed.surface.written).toEqual([])
    const exited = await mounted({ info: { state: 'exited', exit_code: 4 }, screen: '$ exit 4' })
    expect(exited.actor.getSnapshot().context.exit).toEqual({ code: 4, signal: null })
  })

  it('restarts an ended terminal in a new shell that replaces the old screen', async () => {
    const { actor, core, surface } = await mounted({ frames: [output('bye'), { kind: 'exited', code: 0, signal: null }], afterRestart: [output('$ ')] })
    expect(stateOf(actor)).toBe('ended')
    const resets = surface.resets
    actor.send({ type: 'RESTART' })
    await flush()
    expect(stateOf(actor)).toBe('attached')
    expect(core.starts).toHaveLength(2)
    expect(surface.resets).toBeGreaterThan(resets)
    expect(actor.getSnapshot().context.exit).toBeNull()
    expect(surface.written.at(-1)).toBe('$ ')
  })

  it('restarts a terminal the app quit under, from the saved screen', async () => {
    const { actor, core } = await mounted({ info: { state: 'stopped_by_quit' }, screen: null, afterRestart: [output('$ ')] })
    actor.send({ type: 'RESTART' })
    await flush()
    expect(stateOf(actor)).toBe('attached')
    expect(core.starts).toEqual([{ cols: 80, rows: 24 }])
    expect(actor.getSnapshot().context.noScreen).toBe(false)
  })

  it('fails when the shell cannot start, and retries', async () => {
    const { actor, core } = await mounted({ startError: 'the folder does not exist' })
    expect(stateOf(actor)).toBe('failed')
    expect(actor.getSnapshot().context.error).toBe('the folder does not exist')
    actor.send({ type: 'RETRY' })
    await flush()
    expect(core.starts).toHaveLength(2)
  })

  it('fails when the stream ends without an exit, and when the surface cannot load', async () => {
    const core = fakeTerminalCore()
    const dropped = createActor(terminalViewMachine, { input: { id: 't', core, zoom: createZoomStore(), loadSurface: () => Promise.reject(new Error('no webgl, no dom')), onLeave: () => undefined } })
    dropped.start()
    dropped.send({ type: 'PROPS', element: document.createElement('div'), box: BOX, entered: false })
    await flush()
    expect(stateOf(dropped)).toBe('failed')
    expect(dropped.getSnapshot().context.error).toBe('no webgl, no dom')
    const live = await mounted()
    live.actor.send({ type: 'CLOSED' })
    expect(stateOf(live.actor)).toBe('failed')
    expect(live.actor.getSnapshot().context.error).toMatch(/connection/)
  })

  it('detaches when the view goes away, and the process is left alone', async () => {
    const { actor, core } = await mounted()
    actor.stop()
    expect(core.detached()).toBe(1)
    expect(core.inputs).toEqual([])
  })

  it('follows full screen with the font at 100% and a grid for the screen', async () => {
    const { actor, core, surface, zoom } = await mounted()
    zoom.set({ scale: 0.5, settled: true })
    await flush()
    expect(surface.fonts.at(-1)).toBe(6.5)
    actor.send({ type: 'FULLSCREEN', on: true, box: { w: 1280, h: 800 } })
    expect(surface.fonts.at(-1)).toBe(13)
    expect(core.resizes.at(-1)).toEqual({ cols: 158, rows: 47 })
    actor.send({ type: 'FULLSCREEN', on: false, box: BOX })
    expect(surface.fonts.at(-1)).toBe(6.5)
    expect(core.resizes.at(-1)).toEqual({ cols: 80, rows: 24 })
  })

  it('writes what the program sends while attached', async () => {
    const { core, surface } = await mounted()
    core.push(output('hello'))
    expect(surface.written.at(-1)).toBe('hello')
    expect(text('x')).toBeInstanceOf(Uint8Array)
  })
})

function handlersIgnoredAfterExit(core: FakeTerminal) {
  expect(core.inputs).toEqual([])
}
