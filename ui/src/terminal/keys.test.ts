import { describe, expect, it } from 'vitest'
import { isMac, keyAction, type KeyEventLike } from './keys'
import { parseOsc52 } from './osc'

const key = (name: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({ key: name, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...mods })
const mac = { mac: true, hasSelection: false }
const linux = { mac: false, hasSelection: false }

describe('the terminal key table', () => {
  it('sends ESC CR for Shift+Enter, what Claude Code installs for VS Code', () => {
    expect(keyAction(key('Enter', { shiftKey: true }), mac)).toEqual({ type: 'send', data: '\x1b\r' })
    expect(keyAction(key('Enter', { shiftKey: true }), linux)).toEqual({ type: 'send', data: '\x1b\r' })
    expect(keyAction(key('Enter'), mac)).toEqual({ type: 'pass' })
    expect(keyAction(key('Enter', { shiftKey: true, ctrlKey: true }), mac)).toEqual({ type: 'pass' })
  })

  it('copies with a selection and does nothing without one, on macOS', () => {
    expect(keyAction(key('c', { metaKey: true }), { mac: true, hasSelection: true })).toEqual({ type: 'copy' })
    expect(keyAction(key('c', { metaKey: true }), mac)).toEqual({ type: 'ignore' })
    expect(keyAction(key('C', { metaKey: true }), { mac: true, hasSelection: true })).toEqual({ type: 'copy' })
  })

  it('pastes and selects all with ⌘V and ⌘A', () => {
    expect(keyAction(key('v', { metaKey: true }), mac)).toEqual({ type: 'paste' })
    expect(keyAction(key('a', { metaKey: true }), mac)).toEqual({ type: 'select-all' })
  })

  it('keeps Ctrl+C, D, Z, Esc and the arrows for the program', () => {
    for (const name of ['c', 'd', 'z']) {
      expect(keyAction(key(name, { ctrlKey: true }), mac)).toEqual({ type: 'pass' })
      expect(keyAction(key(name, { ctrlKey: true }), linux)).toEqual({ type: 'pass' })
    }
    for (const name of ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']) expect(keyAction(key(name), mac)).toEqual({ type: 'pass' })
  })

  it('uses Ctrl+Shift for the clipboard on Linux, where Ctrl+C is the interrupt', () => {
    expect(keyAction(key('C', { ctrlKey: true, shiftKey: true }), { mac: false, hasSelection: true })).toEqual({ type: 'copy' })
    expect(keyAction(key('V', { ctrlKey: true, shiftKey: true }), linux)).toEqual({ type: 'paste' })
    expect(keyAction(key('A', { ctrlKey: true, shiftKey: true }), linux)).toEqual({ type: 'select-all' })
    expect(keyAction(key('c', { metaKey: true }), linux)).toEqual({ type: 'pass' })
  })

  it('leaves with ⌘Esc (Ctrl+Esc on Linux) and only with it', () => {
    expect(keyAction(key('Escape', { metaKey: true }), mac)).toEqual({ type: 'leave' })
    expect(keyAction(key('Escape', { ctrlKey: true }), linux)).toEqual({ type: 'leave' })
    expect(keyAction(key('Escape', { ctrlKey: true }), mac)).toEqual({ type: 'pass' })
    expect(keyAction(key('Escape', { metaKey: true }), linux)).toEqual({ type: 'pass' })
    expect(keyAction(key('Escape', { metaKey: true, shiftKey: true }), mac)).toEqual({ type: 'pass' })
  })

  it('leaves composed input to xterm.js', () => {
    expect(keyAction(key('Enter', { shiftKey: true, isComposing: true }), mac)).toEqual({ type: 'pass' })
    expect(keyAction(key('Process', { keyCode: 229 }), mac)).toEqual({ type: 'pass' })
    expect(keyAction(key('Escape', { metaKey: true, isComposing: true }), mac)).toEqual({ type: 'pass' })
  })

  it('tells macOS from the rest by the platform string', () => {
    expect(isMac('MacIntel')).toBe(true)
    expect(isMac('Linux x86_64')).toBe(false)
    expect(isMac('Win32')).toBe(false)
  })
})

describe('OSC 52', () => {
  it('writes the clipboard from base64 text, including UTF-8', () => {
    expect(parseOsc52(`c;${btoa('hello')}`)).toEqual({ kind: 'write', text: 'hello' })
    const utf8 = String.fromCharCode(...new TextEncoder().encode('café ✓'))
    expect(parseOsc52(`c;${btoa(utf8)}`)).toEqual({ kind: 'write', text: 'café ✓' })
    expect(parseOsc52(`;${btoa('x')}`)).toEqual({ kind: 'write', text: 'x' })
  })

  it('refuses reads and ignores what it cannot decode', () => {
    expect(parseOsc52('c;?')).toEqual({ kind: 'refused' })
    expect(parseOsc52('c;***not base64***')).toEqual({ kind: 'ignored' })
    expect(parseOsc52('nothing')).toEqual({ kind: 'ignored' })
  })
})
