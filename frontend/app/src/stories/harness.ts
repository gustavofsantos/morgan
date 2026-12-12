import type { ActorRefFrom, AnyEventObject, AnyStateMachine, InputFrom } from 'xstate'
import { createActor, setup } from 'xstate'

/**
 * Runs `machine` as the child of a stand-in for the app, so a component that takes an actor can be shown
 * alone. What the child asks of the app (a notice, closing a panel) goes to `heard`, an action in the panel.
 */
export function childOf<M extends AnyStateMachine>(machine: M, input: InputFrom<M>, heard: (event: AnyEventObject) => void) {
  const parent = setup({ actors: { child: machine as AnyStateMachine } }).createMachine({
    invoke: { id: 'child', src: 'child', input },
    on: { '*': { actions: ({ event }) => heard(event) } },
  })
  return createActor(parent).start().getSnapshot().children.child as ActorRefFrom<M>
}
