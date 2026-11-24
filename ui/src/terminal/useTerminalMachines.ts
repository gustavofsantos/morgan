// The board's terminal machines (#182, #186): "New terminal" and removing terminal nodes. One hook so
// the board makes both where it makes its other machines.
import { useActorRef } from '@xstate/react'
import { newTerminalMachine } from './newTerminal'
import { removeTerminalMachine } from './removeTerminal'

export function useTerminalMachines() {
  return { terminals: useActorRef(newTerminalMachine), terminalRemoval: useActorRef(removeTerminalMachine) }
}
