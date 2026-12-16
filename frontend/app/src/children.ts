import { addendaMachine } from './addenda/machine'
import { agentsMachine } from './agents/machine'
import { whiteboardMachine } from './board/machine'
import { finderMachine } from './finder/machine'
import { settingsMachine } from './settings/machine'
import { taskboardMachine } from './tasks/machine'

/** The machines the app runs as children, by the id it gives each one. */
export const children = {
  whiteboard: whiteboardMachine,
  taskboard: taskboardMachine,
  settings: settingsMachine,
  agents: agentsMachine,
  addenda: addendaMachine,
  finder: finderMachine,
}
