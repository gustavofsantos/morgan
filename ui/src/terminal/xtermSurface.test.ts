// The xterm.js surface (#184, #185) against a stand-in library: what it asks xterm.js for, how keys,
// clipboard, links, titles and the GL fallback are wired. The real renderer needs a canvas; the
// browser e2e (tests/e2e/terminal.spec.ts) covers xterm.js itself.
import { describe, expect, it, vi } from 'vitest'
import { createSurface, type SurfaceHandlers, type XtermLib } from './xtermSurface'
import { text } from './fakeCore'
import { createGlBudget } from './glBudget'

type KeyHandler = (event: KeyboardEvent) => boolean
type Listener<T> = (value: T) => void

function fakeLib(options: { webgl?: 'ok' | 'throws' } = {}) {
  const log = { writes: [] as string[], resizes: [] as unknown[], loaded: [] as string[], osc: new Map<number, (data: string) => boolean>(), keys: undefined as KeyHandler | undefined,
    data: undefined as Listener<string> | undefined, binary: undefined as Listener<string> | undefined, title: undefined as Listener<string> | undefined, bell: undefined as (() => void) | undefined,
    pasted: [] as string[], selected: 0, selection: '', constructed: undefined as unknown, links: undefined as ((event: MouseEvent, uri: string) => void) | undefined, glLost: undefined as (() => void) | undefined, glDisposed: 0, disposed: 0, focus: [] as boolean[], refreshed: [] as number[][] }
  class FakeTerminal {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    unicode = { activeVersion: '6' }
    parser = { registerOscHandler: (id: number, handler: (data: string) => boolean) => { log.osc.set(id, handler); return { dispose() {} } } }
    constructor(constructed: unknown) { log.constructed = constructed }
    open() {}
    loadAddon(addon: { name: string }) { log.loaded.push(addon.name) }
    attachCustomKeyEventHandler(handler: KeyHandler) { log.keys = handler }
    onData(listener: Listener<string>) { log.data = listener; return { dispose() {} } }
    onBinary(listener: Listener<string>) { log.binary = listener; return { dispose() {} } }
    onTitleChange(listener: Listener<string>) { log.title = listener; return { dispose() {} } }
    onBell(listener: () => void) { log.bell = listener; return { dispose() {} } }
    write(bytes: Uint8Array, done?: () => void) { log.writes.push(new TextDecoder().decode(bytes)); done?.() }
    reset() { log.writes.push('<reset>') }
    resize(cols: number, rows: number) { log.resizes.push({ cols, rows }) }
    focus() { log.focus.push(true) }
    blur() { log.focus.push(false) }
    hasSelection() { return log.selection !== '' }
    getSelection() { return log.selection }
    selectAll() { log.selected++ }
    paste(value: string) { log.pasted.push(value) }
    refresh(start: number, end: number) { log.refreshed.push([start, end]) }
    dispose() { log.disposed++ }
  }
  class FakeWebgl {
    name = 'webgl'
    constructor() { if (options.webgl === 'throws') throw new Error('no webgl') }
    onContextLoss(listener: () => void) { log.glLost = listener }
    dispose() { log.glDisposed++ }
  }
  class FakeUnicode { name = 'unicode11' }
  class FakeLinks { name = 'links'; constructor(handler: (event: MouseEvent, uri: string) => void) { log.links = handler } }
  const lib = { Terminal: FakeTerminal, WebglAddon: FakeWebgl, Unicode11Addon: FakeUnicode, WebLinksAddon: FakeLinks } as unknown as XtermLib
  return { lib, log }
}

function handlers(): SurfaceHandlers & { calls: unknown[][] } {
  const calls: unknown[][] = []
  return {
    calls,
    data: (...args) => calls.push(['data', ...args]),
    title: (...args) => calls.push(['title', ...args]),
    bell: () => calls.push(['bell']),
    leave: () => calls.push(['leave']),
    link: (...args) => calls.push(['link', ...args]),
  }
}

const options = (mac = true) => ({ element: document.createElement('div'), grid: { cols: 100, rows: 30 }, fontSize: 13, fontFamily: 'mono', theme: { background: '#000' }, mac })
const keydown = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init)

describe('the xterm.js surface', () => {
  it('opens a grid with the settings a desktop terminal needs', () => {
    const { lib, log } = fakeLib()
    createSurface(lib, options(), handlers())
    expect(log.constructed).toMatchObject({ cols: 100, rows: 30, fontSize: 13, macOptionIsMeta: true, allowProposedApi: true, scrollback: 10_000, theme: { background: '#000' } })
    expect(log.loaded).toEqual(['webgl', 'unicode11', 'links'])
  })

  it('draws with the DOM renderer when WebGL is missing or its context is lost', () => {
    const missing = fakeLib({ webgl: 'throws' })
    createSurface(missing.lib, options(), handlers())
    expect(missing.log.loaded).toEqual(['unicode11', 'links'])
    const lost = fakeLib()
    createSurface(lost.lib, options(), handlers())
    lost.log.glLost?.()
    expect(lost.log.glDisposed).toBe(1)
    // The DOM renderer redraws the whole screen at once: nothing stays blank.
    expect(lost.log.refreshed).toEqual([[0, 23]])
  })

  it('gives WebGL to the first terminals only, and the slot back when one is lost or goes away', () => {
    const gl = createGlBudget(2)
    const first = fakeLib()
    const one = createSurface(first.lib, { ...options(), gl }, handlers())
    const second = fakeLib()
    createSurface(second.lib, { ...options(), gl }, handlers())
    const third = fakeLib()
    createSurface(third.lib, { ...options(), gl }, handlers())
    expect(third.log.loaded).toEqual(['unicode11', 'links'])
    expect(gl.inUse()).toBe(2)
    second.log.glLost?.()
    expect(gl.inUse()).toBe(1)
    one.dispose()
    one.dispose()
    expect(gl.inUse()).toBe(0)
    const missing = fakeLib({ webgl: 'throws' })
    createSurface(missing.lib, { ...options(), gl }, handlers())
    expect(gl.inUse()).toBe(0)
    gl.give()
    expect(gl.inUse()).toBe(0)
  })

  it('forwards keys, binary mouse reports, titles and bells', () => {
    const { lib, log } = fakeLib()
    const given = handlers()
    createSurface(lib, options(), given)
    log.data?.('ls')
    log.binary?.('\x1b[M')
    log.title?.('claude')
    log.bell?.()
    expect(given.calls).toEqual([['data', 'ls', false], ['data', '\x1b[M', true], ['title', 'claude'], ['bell']])
  })

  it('maps Shift+Enter, the leave key and clipboard keys, and lets the rest through', async () => {
    const write = vi.fn(async () => undefined)
    const read = vi.fn(async () => 'pasted text')
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write, readText: read }, configurable: true })
    const { lib, log } = fakeLib()
    const given = handlers()
    createSurface(lib, options(true), given)
    expect(log.keys?.(keydown({ key: 'Enter', shiftKey: true }))).toBe(false)
    expect(given.calls.at(-1)).toEqual(['data', '\x1b\r', false])
    expect(log.keys?.(keydown({ key: 'Escape', metaKey: true }))).toBe(false)
    expect(given.calls.at(-1)).toEqual(['leave'])
    expect(log.keys?.(keydown({ key: 'c', ctrlKey: true }))).toBe(true)
    expect(log.keys?.(keydown({ key: 'Escape' }))).toBe(true)
    expect(log.keys?.(new KeyboardEvent('keyup', { key: 'Enter', shiftKey: true }))).toBe(true)
    expect(log.keys?.(keydown({ key: 'c', metaKey: true }))).toBe(false)
    expect(write).not.toHaveBeenCalled()
    log.selection = 'abc'
    expect(log.keys?.(keydown({ key: 'c', metaKey: true }))).toBe(false)
    expect(write).toHaveBeenCalledWith('abc')
    expect(log.keys?.(keydown({ key: 'v', metaKey: true }))).toBe(false)
    await vi.waitFor(() => expect(log.pasted).toEqual(['pasted text']))
    expect(log.keys?.(keydown({ key: 'a', metaKey: true }))).toBe(false)
    expect(log.selected).toBe(1)
  })

  it('opens links only with the modifier: ⌘ on macOS, Ctrl elsewhere', () => {
    const mac = fakeLib()
    const macHandlers = handlers()
    createSurface(mac.lib, options(true), macHandlers)
    mac.log.links?.(new MouseEvent('click'), 'https://example.com')
    mac.log.links?.(new MouseEvent('click', { metaKey: true }), 'https://example.com/a')
    expect(macHandlers.calls).toEqual([['link', 'https://example.com/a']])
    const linux = fakeLib()
    const linuxHandlers = handlers()
    createSurface(linux.lib, options(false), linuxHandlers)
    linux.log.links?.(new MouseEvent('click', { metaKey: true }), 'https://example.com')
    linux.log.links?.(new MouseEvent('click', { ctrlKey: true }), 'https://example.com/b')
    expect(linuxHandlers.calls).toEqual([['link', 'https://example.com/b']])
  })

  it('writes OSC 52 to the clipboard and never answers a read', () => {
    const write = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write, readText: vi.fn() }, configurable: true })
    const { lib, log } = fakeLib()
    createSurface(lib, options(), handlers())
    const osc = log.osc.get(52)
    expect(osc?.(`c;${btoa('from tmux')}`)).toBe(true)
    expect(write).toHaveBeenCalledWith('from tmux')
    expect(osc?.('c;?')).toBe(true)
    expect(write).toHaveBeenCalledOnce()
  })

  it('writes, redraws, resizes, changes the font and disposes', () => {
    const { lib, log } = fakeLib()
    const done = vi.fn()
    const surface = createSurface(lib, options(), handlers())
    surface.write(text('hi'), done)
    surface.reset()
    surface.resize({ cols: 90, rows: 20 })
    surface.setFontSize(26)
    surface.focus()
    surface.blur()
    expect(log.writes).toEqual(['hi', '<reset>'])
    expect(done).toHaveBeenCalled()
    expect(log.resizes).toEqual([{ cols: 90, rows: 20 }])
    expect(log.focus).toEqual([true, false])
    expect(surface.cell()).toEqual({ w: 8, h: 16 })
    surface.dispose()
    expect(log.disposed).toBe(1)
  })
})
