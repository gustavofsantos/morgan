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
    id: 'c-reversal', kind: 'doc', x: 80, y: 80, mode: 'expanded', title: 'Reversal examples',
    blocks: [
      { type: 'heading', level: 2, text: 'When a posting is reversed' },
      { text: 'A reversal books the opposite entry on the same ledger, dated today, and links back to the original.' },
      { type: 'list_item', text: 'Partial reversals keep the remaining amount open.' },
      { type: 'list_item', text: 'A reversed reversal is a new posting, never an undo.' },
      { type: 'callout', text: 'Agents propose reversals; a person confirms them.' },
    ],
  },
  { id: 'c-posting', kind: 'doc', x: 700, y: 120, title: 'Posting rules', blocks: [{ text: 'Every posting names a ledger, an amount and a reason.' }, { type: 'quote', text: 'Nothing is deleted; corrections are new entries.' }] },
  { id: 'n-open', kind: 'postit', x: 700, y: 420, text: 'Ask finance: do reversals need a second approver?' },
  { id: 'n-todo', kind: 'postit', x: 1010, y: 420, text: 'Check the SAP export before Friday' },
]

const CONNECTIONS: [string, string][] = [['c-reversal', 'c-posting'], ['c-posting', 'n-open']]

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
export async function sampleBoard(): Promise<BoardReplicas> {
  await automergeReady
  const contents = new Map<string, A.Doc<ContentDoc>>()
  let z: string | null = null
  const nodes: BoardDoc['nodes'] = {}
  for (const node of NODES) {
    contents.set(node.id, contentDoc(node))
    z = keyBetween(z, null) as string
    const mode = node.mode ?? 'minimized'
    const { w, h } = NODE_SIZES[node.kind][mode]
    nodes[`node-${node.id}`] = { kind: scalar(node.kind), content_id: scalar(node.id), x: node.x, y: node.y, w, h, mode: scalar(mode), z: scalar(z), created_at: Date.now() }
  }
  const connections: BoardDoc['connections'] = {}
  for (const [index, [from, to]] of CONNECTIONS.entries()) connections[`edge-${index}`] = { from_node: scalar(`node-${from}`), to_node: scalar(`node-${to}`) }
  const doc = A.from<BoardDoc>({ meta: { title: scalar('Invoice reversal') }, nodes, connections })
  return new BoardReplicas({ id: 'b-reversal', doc, contents })
}
