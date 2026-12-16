import type { Morgan } from '@morgan/client'

/** Something the stack asks of Morgan, one at a time. */
export type AddendaWrite =
  | { op: 'add'; note: string; text: string }
  | { op: 'remove'; addendum: string }
  | { op: 'copy'; text: string }
  | { op: 'open'; url: string }

/** The addendum being written, under its note. */
export interface Writing { note: string; text: string }

export interface AddendaContext {
  morgan: Morgan
  /** The note whose stack is open; one at a time. */
  open: string | null
  writing: Writing | null
  /** Addenda an agent added while the app was open, not seen yet: their sheet gets the orange outline. Never stored. */
  fresh: string[]
  queue: AddendaWrite[]
}

export type AddendaEvent =
  /** `ids`: the note's addenda, now seen. */
  | { type: 'openStack'; note: string; ids: string[] }
  | { type: 'closeStack' }
  /** Closes the note's stack if it is the open one (a card being dragged). */
  | { type: 'collapse'; note: string }
  | { type: 'startAdd'; note: string }
  | { type: 'type'; text: string }
  | { type: 'submit' }
  | { type: 'cancel' }
  | { type: 'remove'; addendum: string }
  | { type: 'copy'; text: string }
  | { type: 'openLink'; url: string }
  /** An agent added addenda: `text` is the notice, `change` what its Desfazer takes back. */
  | { type: 'agentAdded'; ids: string[]; text: string; change: string }
