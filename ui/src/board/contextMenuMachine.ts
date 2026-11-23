// The board's right-click menu: what it offers for a target (pure) and when it is open (machine).
// Actions that used to be buttons on nodes live here, so the canvas stays clean.
import { assign, setup } from 'xstate'
import { componentOf } from './components/registry'
import type { NodeMode } from './model'

export type MenuTarget = { nodeId: string; kind: string; mode: NodeMode }
export type MenuAction = 'open-focus' | 'rename' | 'toggle-mode' | 'edit' | 'convert' | 'remove'
export type MenuItem = { action: MenuAction; label: string; hint?: string; danger?: boolean }

/** A shape (#155) has no content to open or convert: edit its text, or remove it. */
const SHAPE_MENU: readonly MenuItem[] = [
  { action: 'edit', label: 'Edit text', hint: 'Enter' },
  { action: 'remove', label: 'Remove from board', hint: 'Del', danger: true },
]

/** What the menu offers for a target: a shape's or a text item's, or its component kind's menu (components/registry.ts). */
export function menuItems({ kind, mode }: MenuTarget): readonly MenuItem[] {
  return kind === 'shape' || kind === 'text' ? SHAPE_MENU : componentOf(kind).menu(mode)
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
