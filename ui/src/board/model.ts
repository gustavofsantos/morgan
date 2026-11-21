// Read side of the board and content docs. Mirrors crates/morgan-core/src/board.rs:
// keep field names and defaults in sync with it.
//
// String fields that are not editable text (`kind`, `content_id`, `mode`, `z`,
// `meta.title`) are Automerge scalar strings. The core reads only scalars there,
// and JS loads them as `ImmutableString`. A plain JS string would be written as
// collaborative Text instead, so writes must go through `scalar()`.
import { ImmutableString, isImmutableString } from '@automerge/automerge/slim'
import { isOrderKey, keyBetween } from './fractional'

/** A string field value to write: stored as a scalar the core can read. */
export const scalar = (value: string): ImmutableString => new ImmutableString(value)

/** A scalar string field as read from a doc (or Text, from older or foreign writers). */
export function readString(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (isImmutableString(value)) return value.val
  return undefined
}

/** What a content doc is. A session node has no content doc, so content code takes this type. */
export type ContentKind = 'doc' | 'postit'
export type NodeKind = ContentKind | 'session'
export type NodeMode = 'minimized' | 'expanded'
export type NodeSize = { w: number; h: number }

export const NODE_SIZES: Record<NodeKind, Record<NodeMode | 'minimum', NodeSize>> = {
  doc: { minimized: { w: 290, h: 230 }, expanded: { w: 760, h: 600 }, minimum: { w: 160, h: 100 } },
  postit: { minimized: { w: 180, h: 150 }, expanded: { w: 360, h: 300 }, minimum: { w: 100, h: 80 } },
  // The 82 px orb and its caption; keep in sync with `NodeKind::Session.default_size` in the core.
  session: { minimized: { w: 148, h: 136 }, expanded: { w: 148, h: 136 }, minimum: { w: 148, h: 136 } },
}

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
  created_at?: number
  archived_at?: unknown
  minimized_size?: NodeSize
  expanded_size?: NodeSize
}

export type BoardConnection = { id: string; from: string; to: string; label: string }
type RawConnection = { from_node?: unknown; to_node?: unknown; label?: unknown; archived_at?: unknown }

export type BoardDoc = {
  meta: { title?: unknown }
  nodes: Record<string, RawNode>
  connections: Record<string, RawConnection>
}

/** `kind` is a scalar (`scalar('doc')`); `title` (doc) and `text` (post-it) are Text. */
export type ContentDoc = {
  kind?: unknown
  title?: string
  text?: string
  created_at?: number
  /** Doc body, keyed by block id; see doc/blocks.ts. Absent on docs from before blocks existed. */
  blocks?: Record<string, unknown>
  tag_ids?: string[]
  threads?: Record<string, unknown>
  /** Set when the content is archived (a deleted note); ms since the Unix epoch. */
  archived_at?: number
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isContentKind = (v: unknown): v is ContentKind => v === 'doc' || v === 'postit'
const isKind = (v: unknown): v is NodeKind => isContentKind(v) || v === 'session'
const isMode = (v: unknown): v is NodeMode => v === 'minimized' || v === 'expanded'

function toNode(id: string, raw: RawNode): BoardNode | null {
  if (raw.archived_at != null) return null
  const { x, y, w, h } = raw
  const kind = readString(raw.kind)
  const mode = readString(raw.mode)
  const content_id = readString(raw.content_id)
  const z = readString(raw.z)
  if (!isKind(kind) || !isMode(mode) || content_id === undefined || z === undefined || !isOrderKey(z)) return null
  if (!isNumber(x) || !isNumber(y) || !isNumber(w) || !isNumber(h)) return null
  return { id, kind, contentId: content_id, x, y, w, h, mode, z }
}

export function readNode(doc: BoardDoc, id: string): BoardNode | null {
  const node = doc.nodes?.[id]
  return typeof node === 'object' && node !== null ? toNode(id, node) : null
}

/** Active nodes in drawing order. An archived or malformed entry (e.g. from a newer schema) is skipped, not fatal. */
export function readNodes(doc: BoardDoc): BoardNode[] {
  const nodes: BoardNode[] = []
  for (const [id, raw] of Object.entries(doc.nodes ?? {})) {
    const node = typeof raw === 'object' && raw !== null ? toNode(id, raw) : null
    if (node) nodes.push(node)
  }
  return nodes.toSorted((a, b) => (a.z < b.z ? -1 : a.z > b.z ? 1 : a.id < b.id ? -1 : 1))
}

/** Edges with both endpoints present in the board's visible nodes. */
export function readConnections(doc: BoardDoc, nodes: readonly BoardNode[]): BoardConnection[] {
  const visible = new Set(nodes.map((node) => node.id))
  const connections: BoardConnection[] = []
  for (const [id, raw] of Object.entries(doc.connections ?? {})) {
    if (!raw || raw.archived_at != null) continue
    const from = readString(raw.from_node)
    const to = readString(raw.to_node)
    if (!from || !to || from === to || !visible.has(from) || !visible.has(to)) continue
    connections.push({ id, from, to, label: readString(raw.label) ?? '' })
  }
  return connections
}

export function nodeModeSize(node: RawNode, kind: NodeKind, mode: NodeMode): NodeSize {
  const stored = node[`${mode}_size`]
  if (stored && isNumber(stored.w) && stored.w > 0 && isNumber(stored.h) && stored.h > 0) return stored
  return NODE_SIZES[kind][mode]
}

/** Order to place a node at an end of the stack. */
export function stackKey(doc: BoardDoc, toFront: boolean): string {
  const nodes = readNodes(doc)
  const key = toFront ? keyBetween(nodes.at(-1)?.z ?? null, null) : keyBetween(null, nodes[0]?.z ?? null)
  if (key === undefined) throw new Error('Board nodes have invalid order keys')
  return key
}

export function contentKind(doc: ContentDoc | undefined): ContentKind | undefined {
  const kind = readString(doc?.kind)
  return isContentKind(kind) ? kind : undefined
}

/** Doc title, or a post-it's first line. */
export function contentTitle(doc: ContentDoc | undefined): string {
  const kind = contentKind(doc)
  if (!doc || !kind) return ''
  const text = kind === 'doc' ? doc.title : doc.text
  return (text ?? '').split('\n', 1)[0]
}

/** Full post-it text (empty for docs). */
export function postitText(doc: ContentDoc | undefined): string {
  return contentKind(doc) === 'postit' ? (doc?.text ?? '') : ''
}

export function boardTitle(doc: BoardDoc): string {
  return readString(doc.meta?.title) ?? ''
}
