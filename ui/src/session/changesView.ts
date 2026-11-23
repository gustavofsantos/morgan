// How a turn's changes read: line markers and tints for text, and the words for each change.
// Pure, so every rule is tested without the DOM. Colour is never the only signal: every row has a
// marker character and a word for screen readers.
import type { ChangedItem, ChangeKind, Edit } from './changesCore'

export type LineMark = '+' | '−' | ' '
export type DiffLine = { mark: LineMark; text: string }
/** A drawn line, with a key that is stable for it: its mark and text, and how many equal lines came before. */
export type ShownLine = DiffLine & { key: string }

/** Cuts long text so one block never takes over the pane. */
export const MAX_LINES = 12
export const MAX_LINE_CHARS = 300

const clip = (text: string) => (text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS - 1).trimEnd()}…` : text)

/**
 * A line diff of two texts: lines only in `before` are removed, lines only in `after` are added,
 * the rest is kept. Uses the longest common subsequence, so a changed line in a long block shows as
 * one removal and one addition and nothing else moves.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  // common[i * width + j]: the length of the longest common subsequence of a[i..] and b[j..].
  const width = b.length + 1
  const common: number[] = Array.from({ length: (a.length + 1) * width }, () => 0)
  const at = (i: number, j: number) => common[i * width + j] ?? 0
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1))
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ mark: ' ', text: a[i] })
      i += 1
      j += 1
    } else if (i < a.length && (j === b.length || at(i + 1, j) >= at(i, j + 1))) {
      out.push({ mark: '−', text: a[i] })
      i += 1
    } else {
      out.push({ mark: '+', text: b[j] })
      j += 1
    }
  }
  return out
}

/** The lines to draw: the diff, each cut, and at most MAX_LINES with a count of what was left out. */
export function shownLines(lines: readonly DiffLine[]): { lines: ShownLine[]; hidden: number } {
  const seen = new Map<string, number>()
  const cut = lines.slice(0, MAX_LINES).map((line): ShownLine => {
    const id = `${line.mark}${line.text}`
    const count = seen.get(id) ?? 0
    seen.set(id, count + 1)
    return { mark: line.mark, text: clip(line.text), key: `${count}${id}` }
  })
  return { lines: cut, hidden: Math.max(0, lines.length - MAX_LINES) }
}

const WORD: Record<ChangeKind, string> = { added: 'Added', removed: 'Removed', moved: 'Moved', edited: 'Edited' }
export const changeWord = (change: ChangeKind) => WORD[change]
/** The marker in the gutter of a change. */
export const MARKER: Record<ChangeKind, string> = { added: '+', removed: '−', moved: '↕', edited: '~' }

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** The lines of a block change: added and removed blocks are all-plus or all-minus; moves keep the text. */
export function blockLines(edit: Extract<Edit, { type: 'block' }>): DiffLine[] {
  switch (edit.change) {
    case 'added': return diffLines('', edit.after ?? '')
    case 'removed': return diffLines(edit.before ?? '', '')
    case 'moved': return diffLines(edit.after ?? '', edit.after ?? '')
    default: return diffLines(edit.before ?? '', edit.after ?? '')
  }
}

/** "2 edited, 1 added": what an item did, in a few words. */
export function itemSummary(item: ChangedItem): string {
  const counts: Record<ChangeKind, number> = { added: 0, removed: 0, moved: 0, edited: 0 }
  for (const edit of item.edits) counts[edit.type === 'text' ? 'edited' : edit.change] += 1
  const parts = (['edited', 'added', 'removed', 'moved'] as const).flatMap((kind) => (counts[kind] > 0 ? [`${counts[kind]} ${kind}`] : []))
  return parts.join(', ')
}

const NODE_NOUNS: Record<string, string> = { postit: 'a post-it', session: 'a session', terminal: 'a terminal' }

/** The words of a node or connection change. */
export function boardEditText(edit: Extract<Edit, { type: 'node' | 'connection' }>): string {
  if (edit.type === 'connection') {
    const label = edit.label ? ` "${edit.label}"` : ''
    return `${changeWord(edit.change)} a connection${label}`
  }
  const what = NODE_NOUNS[edit.node_kind ?? ''] ?? 'a document'
  const title = edit.title ? `: ${edit.title}` : ''
  if (edit.change === 'moved') return `Moved ${what}${title}`
  return `${changeWord(edit.change)} ${what}${title}`
}

export const turnLabel = (turn: number, docs: number) => `Turn ${turn} · ${plural(docs, 'item')}`

/** The node the board should locate for an item, on `boardId`: its own node, or the first placement there. */
export function locateTarget(item: ChangedItem, boardId: string | null, edit?: Edit): string | null {
  if (edit?.type === 'node') return edit.change === 'removed' ? null : edit.node_id
  if (item.kind === 'board') return null
  return item.placements.find((placement) => placement.board_id === boardId)?.node_id ?? null
}
