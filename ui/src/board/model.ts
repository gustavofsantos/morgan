// Read side of the board and content docs. Mirrors crates/morgan-core/src/board.rs:
// keep field names and defaults in sync with it.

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
const isKind = (v: unknown): v is NodeKind => v === 'doc' || v === 'postit'
const isMode = (v: unknown): v is NodeMode => v === 'minimized' || v === 'expanded'

function toNode(id: string, raw: RawNode): BoardNode | null {
  const { kind, content_id, x, y, w, h, mode, z } = raw
  if (!isKind(kind) || !isMode(mode) || typeof content_id !== 'string' || typeof z !== 'string') return null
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
  const text = doc.kind === 'doc' ? doc.title : doc.text
  return String(text ?? '').split('\n', 1)[0]
}

/** Full post-it text (empty for docs). */
export function postitText(doc: ContentDoc | undefined): string {
  return doc?.kind === 'postit' ? String(doc.text ?? '') : ''
}
