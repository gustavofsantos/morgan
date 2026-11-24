// The keys of a terminal in front of xterm.js (#185): a pure table from a key event to what the
// view does with it. xterm.js 6 has no kitty keyboard protocol, so Shift+Enter would send the same
// `\r` as Enter; Claude Code wants `\x1b\r` for a new line. Esc, Ctrl+C, Ctrl+D, Ctrl+Z and the
// arrows belong to the program and pass through unchanged.

export type KeyEventLike = {
  key: string
  shiftKey: boolean
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  /** An IME or dead-key composition is in progress. */
  isComposing?: boolean
  keyCode?: number
}

export type KeyAction =
  /** xterm.js handles it as usual. */
  | { type: 'pass' }
  /** Send these bytes to the program instead. */
  | { type: 'send'; data: string }
  | { type: 'copy' }
  | { type: 'paste' }
  | { type: 'select-all' }
  /** Leave the terminal (⌘Esc, Ctrl+Esc on Linux). */
  | { type: 'leave' }
  /** The key means nothing here: send nothing, do not let the board see it. */
  | { type: 'ignore' }

export type KeyContext = { mac: boolean; hasSelection: boolean }

const PASS: KeyAction = { type: 'pass' }

/** macOS and iPadOS, by the platform string the webview reports. */
export const isMac = (platform: string) => /mac|iphone|ipad/i.test(platform)

/** The key that leaves: ⌘Esc on macOS, Ctrl+Esc elsewhere. */
function leaves(event: KeyEventLike, mac: boolean): boolean {
  return event.key === 'Escape' && !event.altKey && !event.shiftKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
}

/** ⌘C, ⌘V, ⌘A on macOS; Ctrl+Shift+C, V, A elsewhere, because Ctrl+C is the program's interrupt. */
function clipboardKey(event: KeyEventLike, mac: boolean): 'c' | 'v' | 'a' | null {
  if (event.altKey) return null
  const chord = mac ? event.metaKey && !event.ctrlKey && !event.shiftKey : event.ctrlKey && event.shiftKey && !event.metaKey
  const key = event.key.toLowerCase()
  return chord && (key === 'c' || key === 'v' || key === 'a') ? key : null
}

const isShiftEnter = (event: KeyEventLike) => event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey

export function keyAction(event: KeyEventLike, { mac, hasSelection }: KeyContext): KeyAction {
  // Composed input (IME, dead keys) is xterm.js's to read; 229 is the keyCode while composing.
  if (event.isComposing || event.keyCode === 229) return PASS
  if (leaves(event, mac)) return { type: 'leave' }
  if (isShiftEnter(event)) return { type: 'send', data: '\x1b\r' }
  switch (clipboardKey(event, mac)) {
    case 'c':
      return hasSelection ? { type: 'copy' } : { type: 'ignore' }
    case 'v':
      return { type: 'paste' }
    case 'a':
      return { type: 'select-all' }
    default:
      return PASS
  }
}
