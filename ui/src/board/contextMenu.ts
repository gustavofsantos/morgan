// The board's right-click menu: what it offers for a target (pure) and when it is open (machine).
// Actions that used to be buttons on nodes live here, so the canvas stays clean.
import { assign, setup } from 'xstate'
import type { NodeKind, NodeMode } from './model'

export type MenuTarget = { nodeId: string; kind: NodeKind; mode: NodeMode }
export type MenuAction = 'open-focus' | 'rename' | 'toggle-mode' | 'edit' | 'convert' | 'remove'
export type MenuItem = { action: MenuAction; label: string; hint?: string; danger?: boolean }

export function menuItems({ kind, mode }: MenuTarget): readonly MenuItem[] {
  if (kind === 'postit') {
    return [
      { action: 'edit', label: 'Edit', hint: 'Enter' },
      { action: 'convert', label: 'Convert to document' },
      { action: 'remove', label: 'Delete note', hint: 'Del', danger: true },
    ]
  }
  if (kind === 'session') return [{ action: 'remove', label: 'Remove from board', hint: 'Del', danger: true }]
  return [
    { action: 'open-focus', label: 'Open in focus', hint: 'Enter' },
    { action: 'rename', label: 'Rename', hint: 'F2' },
    { action: 'toggle-mode', label: mode === 'expanded' ? 'Minimize' : 'Expand', hint: 'Space' },
    { action: 'remove', label: 'Remove from board', hint: 'Del', danger: true },
  ]
}

type Open = { type: 'OPEN'; x: number; y: number; target: MenuTarget }

export const contextMenuMachine = setup({
  types: {
    context: {} as { x: number; y: number; target: MenuTarget | null },
    events: {} as Open | { type: 'CLOSE' },
  },
}).createMachine({
  id: 'contextMenu',
  context: { x: 0, y: 0, target: null },
  initial: 'closed',
  states: {
    closed: { on: { OPEN: { target: 'open', actions: assign(({ event }) => ({ x: event.x, y: event.y, target: event.target })) } } },
    open: {
      on: {
        // Another right-click moves the menu instead of stacking a second one.
        OPEN: { target: 'open', reenter: true, actions: assign(({ event }) => ({ x: event.x, y: event.y, target: event.target })) },
        CLOSE: { target: 'closed', actions: assign({ target: null }) },
      },
    },
  },
})
