// Read side of the board and content docs. Mirrors crates/morgan-core/src/board.rs:
// keep field names and defaults in sync with it.

import { isImmutableString } from '@automerge/automerge/slim'

export type NodeKind = 'doc' | 'postit'
export type NodeMode = 'minimized' | 'expanded'

export type BoardNode = {
  id: string
  kind: NodeKind
  contentId: string
  x: number
  y: number
  w: number
  h: number
  mode: NodeMode
  z: string
}

type RawNode = {
  kind?: unknown
  content_id?: unknown
  x?: unknown
  y?: unknown
  w?: unknown
  h?: unknown
  mode?: unknown
  z?: unknown
}

export type BoardDoc = {
  meta: { title: string }
  nodes: Record<string, RawNode>
  connections: Record<string, unknown>
}

export type ContentDoc = { kind: 'doc'; title: string } | { kind: 'postit'; text: string }

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const textValue = (v: unknown) => typeof v === 'string' || isImmutableString(v) ? String(v) : undefined
export const contentKind = (doc: ContentDoc): NodeKind => {
  const kind = textValue(doc.kind)
  if (kind !== 'doc' && kind !== 'postit') throw new Error('Invalid content kind')
  return kind
}

function toNode(id: string, raw: RawNode): BoardNode | null {
  const { x, y, w, h } = raw
  const kind = textValue(raw.kind)
  const mode = textValue(raw.mode)
  const content_id = textValue(raw.content_id)
  const z = textValue(raw.z)
  if ((kind !== 'doc' && kind !== 'postit') || (mode !== 'minimized' && mode !== 'expanded') || content_id === undefined || z === undefined) return null
  if (!isNumber(x) || !isNumber(y) || !isNumber(w) || !isNumber(h)) return null
  return { id, kind, contentId: content_id, x, y, w, h, mode, z }
}

/** Nodes in drawing order. A malformed entry (e.g. from a newer schema) is skipped, not fatal. */
export function readNodes(doc: BoardDoc): BoardNode[] {
  const nodes: BoardNode[] = []
  for (const [id, raw] of Object.entries(doc.nodes ?? {})) {
    const node = typeof raw === 'object' && raw !== null ? toNode(id, raw) : null
    if (node) nodes.push(node)
  }
  return nodes.sort((a, b) => (a.z < b.z ? -1 : a.z > b.z ? 1 : a.id < b.id ? -1 : 1))
}

/** Doc title, or a post-it's first line. */
export function contentTitle(doc: ContentDoc | undefined): string {
  if (!doc) return ''
  const text = contentKind(doc) === 'doc' ? (doc as { title: string }).title : (doc as { text: string }).text
  return String(text ?? '').split('\n', 1)[0]
}

/** Full post-it text (empty for docs). */
export function postitText(doc: ContentDoc | undefined): string {
  return doc && contentKind(doc) === 'postit' ? String((doc as { text: string }).text ?? '') : ''
}
