// The activity pane's tabs. The selection lives in the session workspace machine, so collapsing
// and reopening keeps it. Keys follow the WAI-ARIA tabs pattern with automatic activation: the
// arrows move to the next or previous tab (wrapping), Home and End to the first and last.
//
//   SELECT tab | KEY (ArrowRight, ArrowLeft, Home, End) → tab changes
import { assign, setup } from 'xstate'

export const ACTIVITY_TABS = ['changes', 'context'] as const
const CODING_TABS = [...ACTIVITY_TABS, 'terminal'] as const
export type ActivityTab = (typeof CODING_TABS)[number]

/** The tab a key moves to from `tab`, or null for a key the tablist does not handle. */
export function tabAfterKey(tab: ActivityTab, key: string, tabs: readonly ActivityTab[] = ACTIVITY_TABS): ActivityTab | null {
  const index = tabs.indexOf(tab)
  const last = tabs.length - 1
  switch (key) {
    case 'ArrowRight':
      return tabs[index === last ? 0 : index + 1] ?? null
    case 'ArrowLeft':
      return tabs[index === 0 ? last : index - 1] ?? null
    case 'Home':
      return tabs[0] ?? null
    case 'End':
      return tabs[last] ?? null
    default:
      return null
  }
}

type Events = { type: 'SELECT'; tab: ActivityTab; reveal?: boolean } | { type: 'KEY'; key: string } | { type: 'TOGGLE' }

export const activityTabsMachine = setup({
  types: { input: {} as { terminal: boolean } | undefined, context: {} as { tab: ActivityTab; open: boolean; tabs: readonly ActivityTab[] }, events: {} as Events },
}).createMachine({
  id: 'activityTabs',
  context: ({ input }) => ({ tab: 'changes', open: false, tabs: input?.terminal ? CODING_TABS : ACTIVITY_TABS }),
  on: {
    TOGGLE: { actions: assign({ open: ({ context }) => !context.open }) },
    SELECT: { guard: ({ context, event }) => context.tabs.includes(event.tab), actions: assign({ tab: ({ event }) => event.tab, open: ({ context, event }) => context.open || event.reveal !== false }) },
    KEY: {
      guard: ({ context, event }) => tabAfterKey(context.tab, event.key, context.tabs) !== null,
      actions: assign({ tab: ({ context, event }) => tabAfterKey(context.tab, event.key, context.tabs) ?? context.tab }),
    },
  },
})
