// The xterm.js view of one terminal (#184, #185), behind a small interface so the lifecycle machine
// never touches xterm.js and tests pass a fake. xterm.js is lazy: `loadXterm` imports it when a
// terminal first mounts, so a board without terminals never loads it. The surface is created from
// the library it is given, which is how a test supplies a stand-in.
import type { ITerminalInitOnlyOptions, ITerminalOptions, Terminal } from '@xterm/xterm'
import type { WebglAddon } from '@xterm/addon-webgl'
import type { Unicode11Addon } from '@xterm/addon-unicode11'
import type { WebLinksAddon } from '@xterm/addon-web-links'
import type { Grid } from './core'
import { createFit } from './fit'
import { glBudget, type GlBudget } from './glBudget'
import { keyAction } from './keys'
import { parseOsc52 } from './osc'

export type XtermLib = {
  Terminal: new (options: ITerminalOptions & ITerminalInitOnlyOptions) => Terminal
  WebglAddon: new () => WebglAddon
  Unicode11Addon: new () => Unicode11Addon
  WebLinksAddon: new (handler: (event: MouseEvent, uri: string) => void) => WebLinksAddon
}

/** Imports xterm.js and its addons. */
export async function loadXterm(): Promise<XtermLib> {
  const [xterm, , webgl, unicode, links] = await Promise.all([
    import('@xterm/xterm'),
    // xterm.js positions its layers, hides its helper textarea and styles the scrollbar with this sheet.
    import('@xterm/xterm/css/xterm.css'),
    import('@xterm/addon-webgl'),
    import('@xterm/addon-unicode11'),
    import('@xterm/addon-web-links'),
  ])
  return { Terminal: xterm.Terminal, WebglAddon: webgl.WebglAddon, Unicode11Addon: unicode.Unicode11Addon, WebLinksAddon: links.WebLinksAddon }
}

/** What the view tells the machine. */
export type SurfaceHandlers = {
  /** Keyboard, paste and IME output; `binary` for mouse reports. */
  data: (data: string, binary: boolean) => void
  title: (title: string) => void
  bell: () => void
  /** The leave key (⌘Esc, Ctrl+Esc) was pressed. */
  leave: () => void
  /** A link was activated with the modifier (⌘, Ctrl on Linux). */
  link: (url: string) => void
}

export type SurfaceOptions = {
  element: HTMLElement
  grid: Grid
  fontSize: number
  fontFamily: string
  theme: NonNullable<ITerminalOptions['theme']>
  mac: boolean
  /** Who may hold a WebGL context; the app's shared budget unless a test passes its own. */
  gl?: GlBudget
}

export type Surface = {
  /** Writes output; `done` runs when xterm.js has parsed it (the acknowledgement). */
  write: (bytes: Uint8Array, done?: () => void) => void
  /** Clears the screen before a snapshot redraws it. */
  reset: () => void
  resize: (grid: Grid) => void
  setFontSize: (px: number) => void
  /** One cell's size in CSS pixels at the current font. */
  cell: () => { w: number; h: number }
  focus: () => void
  blur: () => void
  dispose: () => void
}

const clipboard = () => (typeof navigator === 'undefined' ? undefined : navigator.clipboard)

/** Copies, pastes and selects, for the key table's clipboard actions. */
function clipboardAction(term: Terminal, type: 'copy' | 'paste' | 'select-all') {
  if (type === 'select-all') term.selectAll()
  else if (type === 'copy') void clipboard()?.writeText(term.getSelection())
  else void clipboard()?.readText().then((text) => term.paste(text), () => undefined)
}

/**
 * Loads the GL renderer when the budget has a slot. Without one, without WebGL, or after losing the
 * context, xterm.js draws with the DOM renderer, redrawn at once so the screen never stays blank.
 * Returns what gives the slot back (once).
 */
function loadWebgl(lib: XtermLib, term: Terminal, budget: GlBudget): () => void {
  if (!budget.take()) return () => undefined
  let held = true
  const release = () => {
    if (held) budget.give()
    held = false
  }
  try {
    const gl = new lib.WebglAddon()
    gl.onContextLoss(() => {
      gl.dispose()
      release()
      term.refresh(0, term.rows - 1)
    })
    term.loadAddon(gl)
  } catch {
    // No WebGL here: the DOM renderer stays.
    release()
  }
  return release
}

function bindKeys(term: Terminal, { mac }: Pick<SurfaceOptions, 'mac'>, handlers: SurfaceHandlers) {
  term.attachCustomKeyEventHandler((event: KeyboardEvent) => {
    if (event.type !== 'keydown') return true
    const action = keyAction(event, { mac, hasSelection: term.hasSelection() })
    switch (action.type) {
      case 'pass':
        return true
      case 'send':
        handlers.data(action.data, false)
        break
      case 'leave':
        handlers.leave()
        break
      case 'ignore':
        break
      default:
        clipboardAction(term, action.type)
    }
    return false
  })
}

function bindLinks(term: Terminal, deps: { lib: XtermLib; mac: boolean; handlers: SurfaceHandlers }) {
  const { lib, mac, handlers } = deps
  const open = (event: MouseEvent, url: string) => {
    if (mac ? event.metaKey : event.ctrlKey) handlers.link(url)
  }
  term.options.linkHandler = { allowNonHttpProtocols: false, activate: open }
  term.loadAddon(new lib.WebLinksAddon(open))
}

/** OSC 52 writes reach the clipboard; reads are refused. */
function bindClipboard(term: Terminal) {
  term.parser.registerOscHandler(52, (data) => {
    const request = parseOsc52(data)
    if (request.kind === 'write') void clipboard()?.writeText(request.text).catch(() => undefined)
    return true
  })
}

/** Dev builds only: the visible screen as text, for browser tests that cannot read a canvas. */
function exposeScreenText(element: HTMLElement, term: Terminal) {
  Object.defineProperty(element, 'morganScreenText', {
    configurable: true,
    get: () => {
      const buffer = term.buffer.active
      return Array.from({ length: term.rows }, (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? '').join('\n')
    },
  })
}

export function createSurface(lib: XtermLib, options: SurfaceOptions, handlers: SurfaceHandlers): Surface {
  const { element, grid, mac } = options
  const term = new lib.Terminal({
    cols: grid.cols,
    rows: grid.rows,
    fontSize: options.fontSize,
    fontFamily: options.fontFamily,
    theme: options.theme,
    scrollback: 10_000,
    macOptionIsMeta: true,
    allowProposedApi: true,
    cursorBlink: true,
  })
  term.open(element)
  if (import.meta.env.DEV) exposeScreenText(element, term)
  const releaseGl = loadWebgl(lib, term, options.gl ?? glBudget)
  term.loadAddon(new lib.Unicode11Addon())
  term.unicode.activeVersion = '11'
  bindKeys(term, { mac }, handlers)
  bindLinks(term, { lib, mac, handlers })
  bindClipboard(term)
  const fit = createFit(element, () => term.element, () => ({ cols: term.cols, rows: term.rows }))
  fit.schedule()
  const subscriptions = [
    term.onData((data) => handlers.data(data, false)),
    term.onBinary((data) => handlers.data(data, true)),
    term.onTitleChange(handlers.title),
    term.onBell(handlers.bell),
  ]
  return {
    write: (bytes, done) => term.write(bytes, done),
    reset: () => term.reset(),
    resize: ({ cols, rows }) => {
      term.resize(cols, rows)
      fit.schedule()
    },
    setFontSize: (px) => {
      term.options.fontSize = px
      fit.schedule()
    },
    // Layout pixels, before the fit's leftover scale: the cell xterm.js laid out.
    cell: () => {
      const screen = element.querySelector<HTMLElement>('.xterm-screen')
      return screen?.offsetWidth && term.cols && term.rows ? { w: screen.offsetWidth / term.cols, h: screen.offsetHeight / term.rows } : { w: 8, h: 16 }
    },
    focus: () => term.focus(),
    blur: () => term.blur(),
    dispose: () => {
      subscriptions.forEach((subscription) => subscription.dispose())
      fit.dispose()
      term.dispose()
      releaseGl()
    },
  }
}
