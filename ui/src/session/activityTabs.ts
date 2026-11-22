// The activity pane's tabs. The selection lives in the session workspace machine, so collapsing
// and reopening keeps it. Keys follow the WAI-ARIA tabs pattern with automatic activation: the
// arrows move to the next or previous tab (wrapping), Home and End to the first and last.
//
//   SELECT tab | KEY (ArrowRight, ArrowLeft, Home, End) → tab changes
import { assign, setup } from 'xstate'

export const ACTIVITY_TABS = ['changes', 'context'] as const
export type ActivityTab = (typeof ACTIVITY_TABS)[number]

/** The tab a key moves to from `tab`, or null for a key the tablist does not handle. */
export function tabAfterKey(tab: ActivityTab, key: string): ActivityTab | null {
  const index = ACTIVITY_TABS.indexOf(tab)
  const last = ACTIVITY_TABS.length - 1
  switch (key) {
    case 'ArrowRight':
      return ACTIVITY_TABS[index === last ? 0 : index + 1] ?? null
    case 'ArrowLeft':
      return ACTIVITY_TABS[index === 0 ? last : index - 1] ?? null
    case 'Home':
      return ACTIVITY_TABS[0]
    case 'End':
      return ACTIVITY_TABS[last] ?? null
    default:
      return null
  }
}

type Events = { type: 'SELECT'; tab: ActivityTab } | { type: 'KEY'; key: string } | { type: 'TOGGLE' }

export const activityTabsMachine = setup({
  types: { context: {} as { tab: ActivityTab; open: boolean }, events: {} as Events },
}).createMachine({
  id: 'activityTabs',
  context: { tab: 'changes', open: false },
  on: {
    TOGGLE: { actions: assign({ open: ({ context }) => !context.open }) },
    SELECT: { actions: assign({ tab: ({ event }) => event.tab, open: true }) },
    KEY: {
      guard: ({ context, event }) => tabAfterKey(context.tab, event.key) !== null,
      actions: assign({ tab: ({ context, event }) => tabAfterKey(context.tab, event.key) ?? context.tab }),
    },
  },
})
