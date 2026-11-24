// What one tool call looks like in the transcript: a one-line summary ("Read Launch checklist",
// "Edited 2 blocks"), the Activity view it belongs to, and the arguments and result as text that is
// clipped until the reader asks for the rest. Pure, so each rule is tested without the DOM.
//
// Titles, queries and names in a summary come from boards and documents, or from the model. They
// are only ever shown as text, on one line, and cut at SUMMARY_CHARS.
import type { ActivityTab } from './activityTabs'
import type { ToolOutcome } from './sessionCore'
import type { ToolStatus } from './transcriptView'

/** The longest a title or query gets inside a summary; CSS also ellipsizes the line. */
export const SUMMARY_CHARS = 60
/** Long text shows this many characters, or this many lines, before the expand control. */
export const CLIP_CHARS = 480
export const CLIP_LINES = 10

export type ToolSummary = {
  /** The line: present tense while the call runs, fails or never answered, past tense once it did. */
  text: string
  /** The Activity view this call belongs to: edits show under Changes, reads under Context. */
  view: ActivityTab | null
}

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** One line of someone else's text: whitespace collapsed, cut with an ellipsis. */
export function oneLine(value: string, max = SUMMARY_CHARS): string {
  const line = value.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

type Phrase = { doing: string; done: string; view: ActivityTab | null }
const phrase = (doing: string, done: string, view: ActivityTab | null): Phrase => ({ doing, done, view })

/** The words for a call. `result` is the successful result, or an empty object until there is one. */
function phraseFor(name: string, args: Record<string, unknown>, result: Record<string, unknown>): Phrase | null {
  switch (name) {
    case 'librarian.consult':
      return phrase('Consulting Librarian', 'Consulted Librarian', 'context')
    case 'fs.edit':
      return phrase('Editing a file', 'Edited a file', 'changes')
    case 'board.read': {
      const title = oneLine(text(result['title']))
      return phrase('Reading the board', title ? `Read ${title}` : 'Read the board', 'context')
    }
    case 'boards.list': {
      const count = list(result['boards']).length
      return phrase('Listing boards', Array.isArray(result['boards']) ? `Listed ${plural(count, 'board')}` : 'Listed boards', 'context')
    }
    case 'doc.read': {
      const title = oneLine(text(result['title']))
      return phrase('Reading a document', title ? `Read ${title}` : 'Read a document', 'context')
    }
    case 'doc.presence':
      return phrase('Checking who is editing', 'Checked who is editing', 'context')
    case 'knowledge.search': {
      const query = oneLine(text(args['query']))
      const what = query ? `for ${query}` : 'the library'
      const found = Array.isArray(result['items']) ? `: ${plural(list(result['items']).length, 'item')}` : ''
      return phrase(`Searching ${what}`, `Searched ${what}${found}`, 'context')
    }
    case 'doc.patch': {
      const ops = list(args['ops'])
      const inserts = ops.length > 0 && ops.every((op) => record(op)['op'] === 'insert')
      // Arguments with no ops are the model's mistake, and the call will fail: do not count to zero.
      const what = ops.length > 0 ? plural(ops.length, 'block') : 'a document'
      const conflicts = list(result['conflicts']).length
      const lost = conflicts > 0 ? `, ${plural(conflicts, 'conflict')}` : ''
      return phrase(`${inserts ? 'Adding' : 'Editing'} ${what}`, `${inserts ? 'Added' : 'Edited'} ${what}${lost}`, 'changes')
    }
    case 'doc.comment':
      return phrase('Commenting on a document', 'Commented on a document', 'changes')
    case 'doc.reply':
      return phrase('Replying to a comment', 'Replied to a comment', 'changes')
    case 'doc.resolve':
      return args['resolved'] === false
        ? phrase('Reopening a comment', 'Reopened a comment', 'changes')
        : phrase('Resolving a comment', 'Resolved a comment', 'changes')
    case 'doc.set_presence':
      return phrase('Showing a cursor', 'Showed a cursor', null)
    case 'node.create': {
      const placed = text(args['content_id']) !== ''
      const kind = args['kind'] === 'postit' ? 'a post-it' : 'a document'
      return placed ? phrase('Placing a document on the board', 'Placed a document on the board', 'changes') : phrase(`Adding ${kind}`, `Added ${kind}`, 'changes')
    }
    case 'postit.create': {
      const note = oneLine(text(args['text']), 40)
      return phrase('Adding a post-it', note ? `Added a post-it: ${note}` : 'Added a post-it', 'changes')
    }
    case 'postit.promote':
      return phrase('Turning a post-it into a document', 'Turned a post-it into a document', 'changes')
    case 'node.move':
      return phrase('Moving a node', 'Moved a node', 'changes')
    case 'connection.create':
      return phrase('Connecting two nodes', 'Connected two nodes', 'changes')
    case 'boards.create': {
      const title = oneLine(text(result['title']))
      return phrase('Creating a board', title ? `Created ${title}` : 'Created a board', 'changes')
    }
    case 'boards.rename': {
      const title = oneLine(text(args['title']))
      return phrase('Renaming a board', title ? `Renamed a board to ${title}` : 'Renamed a board', 'changes')
    }
    case 'boards.pin':
      return args['pinned'] === false ? phrase('Unpinning a board', 'Unpinned a board', 'changes') : phrase('Pinning a board', 'Pinned a board', 'changes')
    case 'boards.archive':
      return phrase('Archiving a board', 'Archived a board', 'changes')
    case 'boards.unarchive':
      return phrase('Restoring a board', 'Restored a board', 'changes')
    case 'boards.duplicate': {
      const title = oneLine(text(result['title']))
      return phrase('Copying a board', title ? `Copied a board as ${title}` : 'Copied a board', 'changes')
    }
    default:
      return todoPhrase(name, args)
  }
}

/** The words for the todo list tools (#167). */
function todoPhrase(name: string, args: Record<string, unknown>): Phrase | null {
  switch (name) {
    case 'todo.create':
      return phrase('Adding a todo list', 'Added a todo list', 'changes')
    case 'todo.add': {
      const count = Array.isArray(args['items']) ? args['items'].length : 0
      return phrase('Adding todo items', `Added ${count} todo ${count === 1 ? 'item' : 'items'}`, 'changes')
    }
    case 'todo.update':
      return phrase('Updating a todo item', 'Updated a todo item', 'changes')
    case 'todo.read':
      return phrase('Reading a todo list', 'Read a todo list', 'context')
    default:
      return null
  }
}

/**
 * The one line for a call. A tool this app does not know is shown by its name: the name is model
 * output, so it stays text and is cut like any title.
 */
export function describeTool(name: string, args: unknown, outcome: ToolOutcome | null, status: ToolStatus): ToolSummary {
  const result = outcome !== null && 'Success' in outcome ? record(outcome.Success) : {}
  const words = phraseFor(name, record(args), result)
  if (words === null) return { text: oneLine(name) || 'Tool call', view: null }
  return { text: status === 'done' ? words.done : words.doing, view: words.view }
}

/** Arguments and results as the reader sees them: text as it is, anything else as indented JSON. */
export function formatPayload(value: unknown): string {
  if (value === undefined) return ''
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2) ?? ''
}

export type Clipped = {
  /** What to show now. */
  shown: string
  /** How many characters the rest holds; 0 when nothing is cut. */
  hidden: number
}

/** The head of `value`: at most `chars` characters and `lines` lines, cut at a line end when one is near. */
export function clip(value: string, chars = CLIP_CHARS, lines = CLIP_LINES): Clipped {
  const byLines = value.split('\n').slice(0, lines).join('\n')
  const head = byLines.length > chars ? byLines.slice(0, chars) : byLines
  return head.length >= value.length ? { shown: value, hidden: 0 } : { shown: head.trimEnd(), hidden: value.length - head.trimEnd().length }
}

/** The three texts a line can clip. */
export type ToolPart = 'arguments' | 'result' | 'error'
/** A clipped text's identity in the disclosure machine. */
export const partKey = (callId: string, part: ToolPart) => `${callId}:${part}`
