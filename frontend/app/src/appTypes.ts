import type { Morgan } from '@morgan/client'
import type { Board, BoardContent, Layout } from '@morgan/protocol'

import type { Heard } from './actors'
import type { Remember } from './addenda/machine'
import type { FinderOut } from './finder/machine'
import type { Thumbs } from './ui/Thumb'
import type { MailEvent } from './mail/machine'
import type { ProjectsEvent } from './projects/machine'

/** How long a notice, and its Undo, stays on screen. */
export const TOAST_MS = 8000

/**
 * A notice; `changes` are what its Desfazer takes back, none for a plain notice; `open` a board it links to.
 * `revert`: the changes are an agent's, so a Desfazer first checks for items edited since. `confirm`: they were,
 * and the button says Reverter mesmo assim.
 */
export interface Toast { text: string; changes: string[]; open?: { board: string; label: string }; revert?: boolean; confirm?: boolean }

export interface AppContext {
  morgan: Morgan
  boards: Board[]
  /** Each board's live notes, by board id, for the thumbnails of Início. */
  thumbs: Record<string, Thumbs>
  loaded: boolean
  /** The board on screen, by id; its content arrives in `current`. */
  boardId: string | null
  current: BoardContent | null
  toast: Toast | null
  picking: boolean
  sidebar: boolean
  /** A new board's title starts in edit mode. */
  naming: boolean
  /** The "Connect an agent" panel is open. */
  connecting: boolean
  /** A note to take the camera to when the board opens, chosen in ⌘K. */
  focus: string | null
}

export type AppEvent =
  | Heard
  | { type: 'home' }
  | { type: 'open'; id: string; note?: string }
  | { type: 'navigate'; board: string | null; note: string | null }
  | { type: 'find' }
  | FinderOut
  | { type: 'newBoard' }
  | { type: 'cancelNew' }
  | { type: 'create'; layout: Layout }
  | { type: 'remove'; id: string }
  | { type: 'rename'; title: string }
  | { type: 'editTitle' }
  | { type: 'undo' }
  | { type: 'copyAddress' }
  | { type: 'copyText'; text: string; done: string }
  | { type: 'connectAgent' }
  | { type: 'closeConnect' }
  | { type: 'openSettings' }
  | { type: 'closeSettings' }
  | { type: 'dismissToast' }
  | { type: 'toggleSidebar' }
  | { type: 'refresh' }
  | { type: 'reloadBoard' }
  | { type: 'toast'; text: string; changes?: string[]; open?: Toast['open']; revert?: boolean; confirm?: boolean }
  | { type: 'sendNote'; note: string; board: string | null }
  /** Goes to Inbox and the mailboxes, and tells them what to show. */
  | { type: 'mail'; event: MailEvent }
  | { type: 'mailKey'; key: string }
  /** Goes to Projects, and tells it what to show. */
  | { type: 'projects'; event: ProjectsEvent }
  | Remember
