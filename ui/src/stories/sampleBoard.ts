// A small board for stories, built as the app builds one: an Automerge board doc, one content doc per
// node, and `BoardReplicas` over them. Nothing here touches the core. The sample ids match the
// fake core's library (fakeTransport.ts), so tags and placements line up.
import { A, automergeReady } from '../board/automerge'
import { keyBetween } from '../board/fractional'
import { NODE_SIZES, scalar, type BoardDoc, type ContentDoc, type ContentKind, type NodeMode } from '../board/model'
import { BoardReplicas } from '../board/replicas'

type SampleBlock = { type?: 'paragraph' | 'heading' | 'list_item' | 'quote' | 'callout'; text: string; level?: number }
type SampleNode = { id: string; kind: ContentKind; x: number; y: number; mode?: NodeMode; title?: string; text?: string; blocks?: SampleBlock[] }

const NODES: SampleNode[] = [
  {
    id: 'c-launch', kind: 'doc', x: 80, y: 80, mode: 'expanded', title: 'Launch checklist',
    blocks: [
      { type: 'heading', level: 2, text: 'Before the summer sale goes live' },
      { text: 'Maya owns the product pages. Priya confirms stock for every promoted SKU two days ahead.' },
      { type: 'list_item', text: 'The free shipping banner is live by Friday at 9:00.' },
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
      ...(block.type === 'list_item' ? { attrs: { list: scalar('bullet') } } : {}),
    }
  }
  return A.from<ContentDoc>({ kind: scalar('doc'), created_at: Date.now(), title: node.title ?? '', blocks, threads: {}, tag_ids: [] })
}

/** The sample board's replicas. Waits for the Automerge WASM, as opening a board does. */
export async function sampleBoard({ includeContent = true } = {}): Promise<BoardReplicas> {
  await automergeReady
  const contents = new Map<string, A.Doc<ContentDoc>>()
  let z: string | null = null
  const nodes: BoardDoc['nodes'] = {}
  for (const node of includeContent ? NODES : []) {
    contents.set(node.id, contentDoc(node))
    z = keyBetween(z, null) as string
    const mode = node.mode ?? 'minimized'
    const { w, h } = NODE_SIZES[node.kind][mode]
    nodes[`node-${node.id}`] = { kind: scalar(node.kind), content_id: scalar(node.id), x: node.x, y: node.y, w, h, mode: scalar(mode), z: scalar(z), created_at: Date.now() }
  }
  const connections: BoardDoc['connections'] = {}
  for (const [index, [from, to]] of (includeContent ? CONNECTIONS : []).entries()) connections[`edge-${index}`] = { from_node: scalar(`node-${from}`), to_node: scalar(`node-${to}`) }
  const doc = A.from<BoardDoc>({ meta: { title: scalar('Summer sale launch') }, nodes, connections })
  return new BoardReplicas({ id: 'b-launch', doc, contents })
}
