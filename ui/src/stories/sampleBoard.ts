// A small board for stories, built as the app opens one: the board's records (as
// `open_board_records` returns them), one Automerge content doc per node, and an open board over
// them. Edits write to the fake core (fakeTransport.ts). The sample ids match the fake core's
// library, so tags and placements line up.
import { A, automergeReady } from '../board/automerge'
import { keyBetween } from '../board/fractional'
import { scalar, type ContentDoc, type ContentKind } from '../board/content'
import { NODE_SIZES, type NodeMode } from '../board/model'
import { createOpenBoard, type OpenBoard } from '../board/openBoard'
import { BoardReplicas } from '../board/replicas'
import type { RecordSnapshot } from '../board/scene/types'

type SampleBlock = { type?: 'paragraph' | 'heading' | 'list_item' | 'quote' | 'callout'; text: string; level?: number; indent?: number }
type SampleNode = { id: string; kind: ContentKind; x: number; y: number; mode?: NodeMode; title?: string; text?: string; blocks?: SampleBlock[] }

export const SAMPLE_BOARD_ID = 'b-launch'

const NODES: SampleNode[] = [
  {
    id: 'c-launch', kind: 'doc', x: 80, y: 80, mode: 'expanded', title: 'Launch checklist',
    blocks: [
      { type: 'heading', level: 2, text: 'Before the summer sale goes live' },
      { text: 'Maya owns the product pages. Priya confirms stock for every promoted SKU two days ahead.' },
      { type: 'list_item', text: 'The free shipping banner is live by Friday at 9:00.' },
      { type: 'list_item', text: 'Maya checks the copy on mobile.', indent: 1 },
      { type: 'list_item', text: 'Priya confirms the threshold per country.', indent: 1 },
      { type: 'list_item', text: 'EU: 60 euros, UK: 50 pounds.', indent: 2 },
      { type: 'list_item', text: 'Out-of-stock items leave the sale grid but stay in search.' },
      { type: 'callout', text: 'Agents draft product copy; Maya approves it.' },
    ],
  },
  { id: 'c-returns', kind: 'doc', x: 700, y: 120, title: 'Returns policy', blocks: [{ text: 'Customers have 30 days to return unused items for a refund or an exchange.' }, { type: 'quote', text: 'Exchanges ship before the return arrives.' }] },
  { id: 'n-open', kind: 'postit', x: 700, y: 420, text: 'Ask Priya: can the warehouse pack gift notes?' },
  { id: 'n-todo', kind: 'postit', x: 1010, y: 420, text: 'Check stock for the 12 sale SKUs before Friday' },
]

const CONNECTIONS: [string, string][] = [['c-launch', 'c-returns'], ['c-returns', 'n-open']]

function contentDoc(node: SampleNode): A.Doc<ContentDoc> {
  if (node.kind === 'postit') return A.from<ContentDoc>({ kind: scalar('postit'), created_at: Date.now(), text: node.text ?? '' })
  let previous: string | null = null
  const blocks: Record<string, unknown> = {}
  for (const [index, block] of (node.blocks ?? []).entries()) {
    const order = keyBetween(previous, null) as string
    previous = order
    blocks[`${node.id}-b${index}`] = {
      order: scalar(order), type: scalar(block.type ?? 'paragraph'), text: block.text,
      ...(block.type === 'heading' ? { attrs: { level: block.level ?? 2 } } : {}),
      ...(block.type === 'list_item' ? { attrs: { list: scalar('bullet'), ...(block.indent ? { indent: block.indent } : {}) } } : {}),
    }
  }
  return A.from<ContentDoc>({ kind: scalar('doc'), created_at: Date.now(), title: node.title ?? '', blocks, threads: {}, tag_ids: [] })
}

/** The sample board's records: the board itself, a node per sample node, and the connectors. */
export function sampleRecords({ includeContent = true } = {}): RecordSnapshot {
  const records: RecordSnapshot = { [SAMPLE_BOARD_ID]: { type: 'board', title: 'Summer sale launch', pinned: true, tag_ids: [] } }
  let z: string | null = null
  for (const node of includeContent ? NODES : []) {
    z = keyBetween(z, null) as string
    const mode = node.mode ?? 'minimized'
    const { w, h } = NODE_SIZES[node.kind][mode]
    records[`node-${node.id}`] = { type: 'node', kind: node.kind, content_id: node.id, x: node.x, y: node.y, w, h, mode, z, created_at: Date.now() }
  }
  for (const [index, [from, to]] of (includeContent ? CONNECTIONS : []).entries()) {
    records[`edge-${index}`] = { type: 'connector', from: { id: `node-${from}` }, to: { id: `node-${to}` } }
  }
  return records
}

/** The sample board, open. Waits for the Automerge WASM, as opening a board does. */
export async function sampleBoard({ includeContent = true } = {}): Promise<OpenBoard> {
  await automergeReady
  const contents = new Map((includeContent ? NODES : []).map((node) => [node.id, contentDoc(node)]))
  const replicas = new BoardReplicas({ id: SAMPLE_BOARD_ID, contents })
  return createOpenBoard({ replicas, records: sampleRecords({ includeContent }), cursor: 0 })
}
