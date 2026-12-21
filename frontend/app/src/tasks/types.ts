import type { Morgan } from '@morgan/client'
import type { Agent, Assignee, Board, BoardContent, Priority, StatusCategory, Task, TaskPatch, ThreadContent } from '@morgan/protocol'

/** A write waiting its turn. */
export type TaskWrite =
  | { op: 'create'; status: string; title: string; description: string; priority: Priority }
  | { op: 'update'; id: string; patch: TaskPatch }
  | { op: 'move'; id: string; status: string; index: number }
  | { op: 'archive'; id: string }
  | { op: 'reply'; agent: string; thread: string; body: string }
  | { op: 'comment'; task: string; body: string }
  | { op: 'editComment'; comment: string; body: string }
  | { op: 'removeComment'; comment: string }
  | { op: 'addStatus'; name: string; category: StatusCategory }
  | { op: 'renameStatus'; status: string; name: string }
  | { op: 'moveStatus'; status: string; index: number }
  | { op: 'removeStatus'; status: string; to: string | null; moved: string[] }
  | { op: 'prefix'; prefix: string }

/** Edits shown before Morgan has them; null: archived. */
export type Pending = Record<string, Partial<Task> | null>

export type View = 'board' | 'list'
export type Grouping = 'status' | 'assignee' | 'priority'
export type Ordering = 'manual' | 'priority' | 'updated'
export type Picker = 'status' | 'priority' | 'assignee'

/** A place in a status: before or after the task under the pointer, or the status's end when `card` is null. */
export interface Over { column: string; card: string | null; after: boolean }

/** A task given to an agent, held for the seconds Undo lasts before it goes to the agent's mailbox. */
export interface Assigning { id: string; assignee: Assignee; name: string }

export interface TaskboardContext {
  morgan: Morgan
  boardId: string
  board: Board | null
  tasks: Record<string, Task>
  agents: Agent[]
  pending: Pending
  view: View
  grouping: Grouping
  ordering: Ordering
  /** The task the keys act on. */
  cursor: string | null
  /** The task whose page is open. */
  open: string | null
  /** The thread of the open task's agent. */
  thread: ThreadContent | null
  /** The status whose composer is open. */
  composing: string | null
  /** A task was saved from the open composer. */
  chained: boolean
  /** The menu open on a task. */
  picking: { picker: Picker; id: string } | null
  assigning: Assigning | null
  /** The Display popover is open. */
  display: boolean
  /** The status settings are open. */
  settings: boolean
  /** Only tasks whose key or title has these words. */
  filter: string | null
  dragging: string | null
  over: Over | null
  offset: { x: number; y: number }
  queue: TaskWrite[]
  /** A task to open once the content has it, from a search. */
  focus: string | null
}

export type Step = 'up' | 'down' | 'left' | 'right'

export type TaskboardEvent =
  | { type: 'content'; content: BoardContent }
  | { type: 'agents'; agents: Agent[] }
  | { type: 'thread'; thread: ThreadContent | null }
  | { type: 'compose'; status?: string }
  | { type: 'save'; title: string; description: string; more?: boolean }
  | { type: 'cancelCompose' }
  | { type: 'openTask'; id?: string }
  | { type: 'closeTask' }
  | { type: 'cursor'; id: string }
  | { type: 'step'; to: Step }
  | { type: 'pick'; picker: Picker; id?: string }
  | { type: 'closePicker' }
  | { type: 'setStatus'; id: string; status: string }
  | { type: 'setPriority'; id: string; priority: Priority }
  | { type: 'setAssignee'; id: string; assignee: Assignee | null }
  | { type: 'sendAssign' }
  | { type: 'undoAssign' }
  | { type: 'edit'; id: string; patch: { title?: string; description?: string } }
  | { type: 'remove'; id?: string }
  | { type: 'reply'; body: string }
  | { type: 'comment'; body: string }
  | { type: 'editComment'; id: string; body: string }
  | { type: 'removeComment'; id: string }
  | { type: 'toggleView' }
  | { type: 'display'; open: boolean }
  | { type: 'group'; grouping: Grouping }
  | { type: 'order'; ordering: Ordering }
  | { type: 'filter'; text: string | null }
  | { type: 'settings'; open: boolean }
  | { type: 'addStatus'; name: string; category: StatusCategory }
  | { type: 'renameStatus'; status: string; name: string }
  | { type: 'moveStatus'; status: string; by: number }
  | { type: 'removeStatus'; status: string; to: string | null }
  | { type: 'prefix'; prefix: string }
  | { type: 'drag'; id: string }
  | { type: 'dragOver'; over: Over | null; offset: { x: number; y: number } }
  | { type: 'drop' }
  | { type: 'dragEnd' }
