import { createActor } from 'xstate'
import { describe, expect, it } from 'vitest'
import { activityTabsMachine } from './activityTabs'
import { toolDisclosureMachine } from './toolDisclosure'

function start() {
  const activity = createActor(activityTabsMachine).start()
  const tools = createActor(toolDisclosureMachine, { input: { activity } }).start()
  return { activity, tools, context: () => tools.getSnapshot().context }
}

describe('tool disclosure', () => {
  it('starts with every line closed and none current', () => {
    const { context } = start()
    expect(context().open).toEqual([])
    expect(context().current).toBeNull()
    expect(context().full).toEqual([])
  })

  it('opens a line when it is activated and closes it when it is activated again', () => {
    const { tools, context } = start()
    tools.send({ type: 'ACTIVATE', call: 'c1', view: 'context' })
    tools.send({ type: 'ACTIVATE', call: 'c2', view: 'changes' })
    expect(context().open).toEqual(['c1', 'c2'])
    tools.send({ type: 'ACTIVATE', call: 'c1', view: 'context' })
    expect(context().open).toEqual(['c2'])
  })

  it('marks the line activated last as current, even when it closes', () => {
    const { tools, context } = start()
    tools.send({ type: 'ACTIVATE', call: 'c1', view: 'context' })
    tools.send({ type: 'ACTIVATE', call: 'c2', view: 'changes' })
    expect(context().current).toBe('c2')
    tools.send({ type: 'ACTIVATE', call: 'c2', view: 'changes' })
    expect(context().current).toBe('c2')
  })

  it('selects the matching Activity tab while preserving sidebar visibility', () => {
    const { tools, activity } = start()
    expect(activity.getSnapshot().context.tab).toBe('changes')
    tools.send({ type: 'ACTIVATE', call: 'c1', view: 'context' })
    expect(activity.getSnapshot().context).toMatchObject({ tab: 'context', open: false })
    activity.send({ type: 'TOGGLE' })
    tools.send({ type: 'ACTIVATE', call: 'c2', view: 'changes' })
    expect(activity.getSnapshot().context).toMatchObject({ tab: 'changes', open: true })
    activity.send({ type: 'TOGGLE' })
    tools.send({ type: 'ACTIVATE', call: 'c2', view: 'changes' })
    expect(activity.getSnapshot().context).toMatchObject({ tab: 'changes', open: false })
  })

  it('leaves the view alone for a call that has none, and works with no Activity pane at all', () => {
    const { tools, activity, context } = start()
    tools.send({ type: 'ACTIVATE', call: 'c1', view: 'context' })
    tools.send({ type: 'ACTIVATE', call: 'c2', view: null })
    expect(activity.getSnapshot().context.tab).toBe('context')
    expect(context().open).toEqual(['c1', 'c2'])
    const alone = createActor(toolDisclosureMachine, { input: { activity: undefined } }).start()
    alone.send({ type: 'ACTIVATE', call: 'c1', view: 'changes' })
    expect(alone.getSnapshot().context.open).toEqual(['c1'])
  })

  it('shows a clipped text in full and clips it again, by key', () => {
    const { tools, context } = start()
    tools.send({ type: 'REVEAL', key: 'c1:result' })
    tools.send({ type: 'REVEAL', key: 'c1:error' })
    expect(context().full).toEqual(['c1:result', 'c1:error'])
    tools.send({ type: 'REVEAL', key: 'c1:result' })
    expect(context().full).toEqual(['c1:error'])
    expect(context().open).toEqual([])
  })
})
