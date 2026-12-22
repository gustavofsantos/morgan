import type { Arrow, EdgeType, NodeType, Notation, NoteColor } from '@morgan/protocol'

import { MorganError } from '../client'

/** The most node types, and the most connection types, a diagram's notation holds. */
export const MAX_TYPES = 10
const TITLE_MAX = 200
const PURPOSE_MAX = 300
const NAME_MAX = 40

/** The colours node types take in turn; the eighth type repeats the first. */
const PALETTE: NoteColor[] = ['yellow', 'orange', 'pink', 'purple', 'blue', 'green', 'white']

/** The colour of the next node type of a notation with `count` types. */
export function nextColor(count: number): NoteColor {
  return PALETTE[count % PALETTE.length] ?? 'yellow'
}

type NodeSpec = [name: string, color: NoteColor, description: string]
type EdgeSpec = [name: string, arrow: Arrow, description: string]

const TEMPLATES = new Map<string, { nodes: NodeSpec[]; edges: EdgeSpec[] }>([
  ['arquitetura', {
    nodes: [
      ['person', 'yellow', 'Who uses the system'],
      ['service', 'blue', 'A process of ours that runs and answers'],
      ['database', 'purple', 'Where the data is kept'],
      ['queue', 'pink', 'Messages waiting for a consumer'],
      ['external system', 'white', "Another company's system"],
    ],
    edges: [
      ['uses', 'fim', 'A person uses a screen'],
      ['calls', 'fim', 'Asks for something and waits for the answer'],
      ['writes', 'fim', 'Stores data'],
      ['publishes', 'fim', 'Puts a message on a queue'],
      ['consumes', 'fim', 'Reads messages from a queue'],
      ['reads', 'fim', 'Fetches stored data'],
    ],
  }],
  ['fluxo', {
    nodes: [
      ['step', 'blue', 'A step of the process'],
      ['decision', 'orange', 'A question with two paths'],
      ['end', 'green', 'Ends the process'],
    ],
    edges: [
      ['goes to', 'fim', 'Moves to the next step'],
      ['if yes', 'fim', 'Path when the answer is yes'],
      ['if no', 'fim', 'Path when the answer is no'],
    ],
  }],
  ['vazio', { nodes: [], edges: [] }],
])

/** A node type with a new id. */
export function nodeType(name: string, color: NoteColor, description: string): NodeType {
  return { id: crypto.randomUUID(), name, color, description }
}

/** A connection type with a new id. */
export function edgeType(name: string, arrow: Arrow, description: string): EdgeType {
  return { id: crypto.randomUUID(), name, arrow, description }
}

/** A copy of a template's notation, with new ids; it keeps the name of its template. */
export function notationFrom(template: string): Notation {
  const spec = TEMPLATES.get(template)
  if (spec == null) throw new MorganError('invalid', `There is no template ${template}`)
  return {
    template,
    nodeTypes: spec.nodes.map(([name, color, description]) => nodeType(name, color, description)),
    edgeTypes: spec.edges.map(([name, arrow, description]) => edgeType(name, arrow, description)),
  }
}

/** A diagram's title: trimmed; empty becomes "Untitled". */
export function diagramTitle(title: string): string {
  const trimmed = title.trim()
  if ([...trimmed].length > TITLE_MAX) throw new MorganError('invalid', `The title is longer than ${TITLE_MAX} characters`)
  return trimmed === '' ? 'Untitled' : trimmed
}

/** A diagram's purpose: trimmed, at most 300 characters. */
export function diagramPurpose(purpose: string): string {
  const trimmed = purpose.trim()
  if ([...trimmed].length > PURPOSE_MAX) throw new MorganError('invalid', `The purpose is longer than ${PURPOSE_MAX} characters`)
  return trimmed
}

/** A type's name: trimmed, from 1 to 40 characters. */
export function typeName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '' || [...trimmed].length > NAME_MAX) {
    throw new MorganError('invalid', `A type name has 1 to ${NAME_MAX} characters`)
  }
  return trimmed
}

/** The room a notation has for one more type of its kind. */
export function checkRoom(count: number): void {
  if (count >= MAX_TYPES) {
    throw new MorganError('invalid', `A diagram has at most ${MAX_TYPES} node types and ${MAX_TYPES} connection types`)
  }
}
