// The board's machines, as the gesture, command and chrome modules share them.
import type { ActorRefFrom } from 'xstate'
import type { newTerminalMachine } from '../terminal/newTerminal'
import type { removeTerminalMachine } from '../terminal/removeTerminal'
import type { connectionsMachine } from './connections'
import type { OpenBoard } from './openBoard'
import type { removalToastMachine } from './removalToast'
import type { selectionMachine } from './selection'
import type { viewportMachine } from './viewport'

export type Machines = {
  actor: ActorRefFrom<typeof viewportMachine>
  selection: ActorRefFrom<typeof selectionMachine>
  connections: ActorRefFrom<typeof connectionsMachine>
  /** The open board: its scene store (records), content replicas and view. */
  board: OpenBoard
  /** The undo toast and ⌘Z memory for removals. */
  removals: ActorRefFrom<typeof removalToastMachine>
  /** "New terminal" (#182): the folder prompt, then the row the node points at. */
  terminals: ActorRefFrom<typeof newTerminalMachine>
  /** Removing terminal nodes (#186): asks first while a program runs, then stops the processes. */
  terminalRemoval: ActorRefFrom<typeof removeTerminalMachine>
}
