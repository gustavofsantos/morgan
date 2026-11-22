import { createContext } from 'react'

/** How something outside the canvas (the Changes tab) asks the open board to show a node. */
export type BoardLocator = {
  /** The board that is open; a changed document is locatable only where it has a node on it. */
  boardId: string | null
  /** Pans the view to the node and selects it. Does nothing for an id the board does not have. */
  locate: (nodeId: string) => void
}

export const LocatorContext = createContext<BoardLocator>({ boardId: null, locate: () => undefined })
