// How the reader works with tool calls in the transcript. A line is a disclosure: activating it
// opens or closes its arguments and result, marks it as the current line, and selects the matching
// Activity tab while preserving sidebar visibility. A long text is clipped until the reader asks for the rest. The state
// lives in the session workspace machine, so collapsing the workspace keeps every line as it was.
//
//   ACTIVATE call view → the call opens or closes, becomes current, and `view` is selected
//   REVEAL key         → a clipped text shows in full, or clips again
import { assign, enqueueActions, setup } from 'xstate'
import type { ActorRefFrom } from 'xstate'
import type { ActivityTab, activityTabsMachine } from './activityTabs'

export type ToolDisclosureInput = {
  /** Where selection of the matching tab goes. Absent where there is no Activity pane. */
  activity: ActorRefFrom<typeof activityTabsMachine> | undefined
}
type Context = ToolDisclosureInput & {
  /** Calls whose arguments and result are showing. */
  open: readonly string[]
  /** The call the reader last activated, whose Activity tab is selected. */
  current: string | null
  /** Clipped texts showing in full (see `partKey`). */
  full: readonly string[]
}
type Events = { type: 'ACTIVATE'; call: string; view: ActivityTab | null } | { type: 'REVEAL'; key: string }

const toggled = (list: readonly string[], item: string) => (list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item])

export const toolDisclosureMachine = setup({
  types: { context: {} as Context, events: {} as Events, input: {} as ToolDisclosureInput },
}).createMachine({
  id: 'toolDisclosure',
  context: ({ input }) => ({ activity: input.activity, open: [], current: null, full: [] }),
  on: {
    ACTIVATE: {
      actions: [
        assign({ open: ({ context, event }) => toggled(context.open, event.call), current: ({ event }) => event.call }),
        enqueueActions(({ context, event, enqueue }) => {
          if (context.activity && event.view) enqueue.sendTo(context.activity, { type: 'SELECT', tab: event.view, reveal: false })
        }),
      ],
    },
    REVEAL: { actions: assign({ full: ({ context, event }) => toggled(context.full, event.key) }) },
  },
})
