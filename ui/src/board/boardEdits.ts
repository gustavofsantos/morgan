// The person's board edits: each is one scene store batch (one undo step), plus the content docs
// it creates or archives. Board records change only through `scene.applyLocal`; content docs stay
// Automerge replicas.
import { componentOf, isKnownKind } from './components/registry'
import type { ContentKind } from './content'
import { isBound, type ConnectorEnd } from './connectors/spec'
import { keyBetween } from './fractional'
import { stackKey, type NodeMode, type NodeSize } from './model'
import type { OpenBoard } from './openBoard'
import {
  archivePatches, connectorPatch, connectorUpdatePatch, kindPatches, labelPatch, movePatches, placementPatch, resizePatch, shapeBoxPatch, shapePlacementPatch, shapeTextPatch, toggleModePatch,
} from './boardPatches'
import type { Patch, SceneRecord } from './scene/types'
import { textContentPatch, textPlacementPatch, textResizePatch, type TextContent } from './text/textPatches'
import { requestItemFocus } from './todo/pendingFocus'
import { uuidv7 } from './uuid'

export type Board = Pick<OpenBoard, 'scene' | 'replicas' | 'view'>

/** What one `archive` call removed: node and connector ids, and the note contents archived with them. */
export type Removal = { nodes: string[]; connections: string[]; notes: string[] }

type At = { x: number; y: number }

/** Creates the content docs and their nodes in one batch, stacked on top in the given order. Returns the node ids. */
export function placeContents(board: Board, items: readonly (At & { kind: ContentKind })[]): string[] {
  const createdAt = Date.now()
  let z: string | null = stackKey(board.view.getSnapshot().items, true)
  const patches = items.map(({ kind, x, y }) => {
    const id = uuidv7(createdAt)
    const contentId = board.replicas.createContent({ kind, id: uuidv7(createdAt), createdAt })
    const patch = placementPatch({ id, kind, contentId, x, y, z: z as string, createdAt })
    z = keyBetween(z, null) ?? null
    return patch
  })
  board.scene.applyLocal(patches)
  return patches.map((patch) => patch.recordId)
}

/** Creates a document or post-it and its node together. */
export const createNode = (board: Board, kind: ContentKind, at: At): string => placeContents(board, [{ kind, ...at }])[0]

/** Places an existing session or terminal row on the board. Neither node has a content doc. */
export function createPointerNode(board: Board, pointer: { kind: 'session' | 'terminal'; id: string }, at: At): string {
  const createdAt = Date.now()
  const id = uuidv7(createdAt)
  const z = stackKey(board.view.getSnapshot().items, true)
  board.scene.applyLocal([placementPatch({ id, kind: pointer.kind, contentId: pointer.id, ...at, z, createdAt })])
  return id
}

/** Places a shape of a type in a box, on top. Returns its id. */
export function createShape(board: Board, shape: string, box: At & NodeSize): string {
  const id = uuidv7()
  const z = stackKey(board.view.getSnapshot().items, true)
  board.scene.applyLocal([shapePlacementPatch({ id, shape, box, z, createdAt: Date.now() })])
  return id
}

/** Places an empty text item at a point (#157), wrapping at `width` when one was dragged out. Returns its id. */
export function createText(board: Board, at: At, width: number | null): string {
  const id = uuidv7()
  const z = stackKey(board.view.getSnapshot().items, true)
  board.scene.applyLocal([textPlacementPatch({ id, at, width, z, createdAt: Date.now() })])
  return id
}

/** Sets a text item's words, size or alignment, and the box they need: one batch, one undo step. */
export function setTextContent(board: Board, id: string, content: TextContent): void {
  const patch = textContentPatch(board.scene.get(id), content)
  if (patch) board.scene.applyLocal([patch])
}

/** Sets the text inside a shape: one batch, so one undo step for a whole edit. */
export function setShapeText(board: Board, id: string, text: string): void {
  const patch = shapeTextPatch(board.scene.get(id), text)
  if (patch) board.scene.applyLocal([patch])
}

type End = string | ConnectorEnd

/**
 * Connects two ends (#156): an item id, an item with an anchor, or a free point. Returns the connector
 * id, or undefined when an end names an item not on the board, or both name the same item.
 */
export function createConnection(board: Board, ends: { from: End; to: End }, arrows?: Record<string, string>): string | undefined {
  const view = board.view.getSnapshot()
  const from = typeof ends.from === 'string' ? { id: ends.from } : ends.from
  const to = typeof ends.to === 'string' ? { id: ends.to } : ends.to
  const onBoard = (end: ConnectorEnd) => !isBound(end) || view.item(end.id) !== undefined
  if (!onBoard(from) || !onBoard(to) || (isBound(from) && isBound(to) && from.id === to.id)) return undefined
  const id = uuidv7()
  board.scene.applyLocal([connectorPatch({ id, from, to, createdAt: Date.now(), arrows })])
  return id
}

/** Sets fields on a connector in one batch: rebinds or frees an end, moves its elbow or label. */
export function updateConnector(board: Board, id: string, set: Record<string, unknown>): void {
  if (board.scene.get(id)?.type !== 'connector') return
  board.scene.applyLocal([connectorUpdatePatch(id, set)])
}

export function labelConnection(board: Board, id: string, label: string): void {
  if (board.scene.get(id)?.type !== 'connector') return
  board.scene.applyLocal([labelPatch(id, label)])
}

/** A drop: every moved node in one batch. */
export function moveNodes(board: Board, ids: readonly string[], delta: At): void {
  const view = board.view.getSnapshot()
  board.scene.applyLocal(movePatches(ids.flatMap((id) => view.item(id) ?? []), delta))
}

/** An arrow-key step. Steps on the same items within a second of each other undo as one (#158). */
export function nudgeNodes(board: Board, ids: readonly string[], delta: At): void {
  const view = board.view.getSnapshot()
  board.scene.applyLocal(movePatches(ids.flatMap((id) => view.item(id) ?? []), delta), { run: `nudge:${ids.join(',')}` })
}

type Resized = { mode: NodeMode; box: NodeSize & { x?: number; y?: number } }

export function resizeNode(board: Board, id: string, change: Resized): void {
  resizeNodes(board, [{ id, ...change }])
}

/** A resize of one item or of the selection's box: every item in one batch. An item whose size stays only moves. */
export function resizeNodes(board: Board, items: readonly (Resized & { id: string })[]): void {
  const patches = items.flatMap(({ id, mode, box }) => {
    const record = board.scene.get(id)
    if (record?.type === 'text' || record?.type === 'shape') return placedResize(record, box)
    if (record?.fields.w === box.w && record.fields.h === box.h) return movedTo(record, box)
    return resizePatch(record, mode, box) ?? []
  })
  if (patches.length > 0) board.scene.applyLocal(patches)
}

/** A shape's or a text item's resize (a text item rewraps or scales, text/textPatches.ts). */
function placedResize(record: SceneRecord, box: Resized['box']): Patch[] {
  const full = { x: box.x ?? (record.fields.x as number), y: box.y ?? (record.fields.y as number), w: box.w, h: box.h }
  const patch = record.type === 'text' ? textResizePatch(record, full) : shapeBoxPatch(record, full)
  return patch ? [patch] : []
}

function movedTo(record: SceneRecord, box: { x?: number; y?: number }): Patch[] {
  if (record.type !== 'node' || box.x === undefined || box.y === undefined) return []
  return [{ recordId: record.id, recordType: 'node', set: { x: box.x, y: box.y } }]
}

export function toggleNodeMode(board: Board, id: string): void {
  const patch = toggleModePatch(board.scene.get(id))
  if (patch) board.scene.applyLocal([patch])
}

/** Converts a post-it to a document in place: its content, then every node on this board that shows it. */
export function promotePostit(board: Board, contentId: string): void {
  if (!board.replicas.promotePostit(contentId)) return
  board.scene.applyLocal(kindPatches(board.scene.records(), contentId, 'doc'))
}

/** Converts a post-it whose text began with `[] ` to a todo list in place (#167): its content, then every node showing it. */
export function noteToTodo(board: Board, contentId: string): void {
  const itemId = board.replicas.noteToTodo(contentId)
  if (!itemId) return
  board.scene.applyLocal(kindPatches(board.scene.records(), contentId, 'todo'))
  requestItemFocus(contentId, itemId)
}

const active = (record: SceneRecord | undefined): record is SceneRecord => record !== undefined && record.fields.archived_at == null

/** Post-it contents that no visible node shows any more, and that are here and not archived. */
function orphanedNotes(board: Board, contentIds: Iterable<string>): string[] {
  const shown = new Set(board.view.getSnapshot().nodes.map((node) => node.contentId))
  return [...new Set(contentIds)].filter((id) => !shown.has(id) && board.replicas.snapshot().contents.has(id) && !board.replicas.isArchived(id))
}

/** The content a node owns (a post-it's, a todo list's): it lives on this board and goes with its node. */
const ownsContent = (kind: unknown): boolean => typeof kind === 'string' && isKnownKind(kind) && componentOf(kind).copy === 'duplicate' && componentOf(kind).content === 'automerge'

const noteContent = (record: SceneRecord): string | undefined =>
  record.type === 'node' && ownsContent(record.fields.kind) && typeof record.fields.content_id === 'string' ? record.fields.content_id : undefined

/**
 * Removes nodes and connectors from the board: sets `archived_at` on them in one batch. A note
 * lives on this board, so a removed note's content is archived too, unless another visible node
 * here still shows it. Documents stay in the library. Returns exactly what changed, for `restore`;
 * null when nothing did.
 */
export function archive(board: Board, nodeIds: readonly string[], connectionIds: readonly string[]): Removal | null {
  const nodes = nodeIds.map((id) => board.scene.get(id)).filter((record) => active(record) && (record.type === 'node' || record.type === 'shape' || record.type === 'text')) as SceneRecord[]
  const connectors = connectionIds.map((id) => board.scene.get(id)).filter((record) => active(record) && record.type === 'connector') as SceneRecord[]
  if (nodes.length === 0 && connectors.length === 0) return null
  const at = Date.now()
  board.scene.applyLocal(archivePatches([...nodes, ...connectors], at))
  const notes = orphanedNotes(board, nodes.flatMap((record) => noteContent(record) ?? []))
  board.replicas.archiveContents(notes, at)
  return { nodes: nodes.map((record) => record.id), connections: connectors.map((record) => record.id), notes }
}

/** Puts back exactly what `archive` removed, as a new batch. Later edits elsewhere are kept. */
export function restore(board: Board, removal: Removal): void {
  const records = [...removal.nodes, ...removal.connections].map((id) => board.scene.get(id)).filter((record) => record?.fields.archived_at != null) as SceneRecord[]
  board.scene.applyLocal(archivePatches(records, null))
  board.replicas.restoreContents(removal.notes)
}

/**
 * After undo or redo: a note's content follows its node. A post-it node that came back gets its
 * content back; one that went away archives its content when no other visible node shows it.
 */
export function followNotes(board: Board, touched: Iterable<string>): void {
  const back: string[] = []
  const gone: string[] = []
  for (const id of touched) {
    const record = board.scene.get(id)
    const content = record && noteContent(record)
    if (!content) continue
    if (active(record)) back.push(content)
    else gone.push(content)
  }
  board.replicas.restoreContents(back)
  board.replicas.archiveContents(orphanedNotes(board, gone), Date.now())
}
