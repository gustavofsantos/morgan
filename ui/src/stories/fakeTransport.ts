// Storybook's stand-in for `../transport`: the Tauri core, in memory. `.storybook/main.ts` swaps
// this module in for the real one, so a story renders the production component against fixtures,
// with no app, no SQLite and no agent. Only the commands the shown screens call are faked; any
// other command rejects by name, so a missing fake is a loud error in the story, not a silent hang.
//
// A story seeds it with `parameters: { core: { boards: [] } }`; the preview resets it per story.
import type { BoardInfo } from '../board/core'
import type { Op, Patch, RecordSnapshot } from '../board/scene/types'
import type { SessionSummary } from '../session/sessionCore'
import type { ActiveWriter, BlockConflict } from '../session/changesCore'
import type { KnowledgeItem, KnowledgeQuery } from '../knowledge/knowledgeCore'
import type { SettingsState, SettingsUpdate } from '../settings/core'
import type { TagNode, TagRef, TaggedItem } from '../tags/core'
import { historyPage, restorePatches, RESTORE_MESSAGE } from './fakeHistory'

export type Unsubscribe = () => void

export type FakeTag = TagRef
/** One tag on one item (board, doc or post-it), as `item_tags` lists it. */
export type FakeItemTag = { target_id: string; tag_id: string }

export type FakeCoreSeed = {
  boards?: BoardInfo[]
  tags?: FakeTag[]
  /** Docs and post-its for Knowledge. Their tags are listed in `itemTags`. */
  items?: KnowledgeItem[]
  itemTags?: FakeItemTag[]
  settings?: SettingsState
  /** Blocks and nodes agents are writing to now (the editing marks). */
  writers?: ActiveWriter[]
  sessions?: SessionSummary[]
  /** Conflict cards, by doc id. */
  conflicts?: BlockConflict[]
  /** Op-log boards: each board's records before any op (as of seq 0). Ops written later are kept in `boardOps`. */
  boardRecords?: Record<string, RecordSnapshot>
  /** Ops already in the log (history), in seq order; later writes continue after the last seq. */
  boardOps?: StoredOp[]
  /** Content docs `open_board_records` sends with a board: doc id to its base64 Automerge save. */
  contents?: Record<string, string>
}

/** An op as the fake core stores it: the wire op, plus the board it belongs to. */
export type StoredOp = Op & { boardId: string }

type Store = Required<FakeCoreSeed> & { changeSeq: number }

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function defaultSettings(): SettingsState {
  return {
    path: '/home/you/.config/morgan/config.toml',
    error: null,
    settings: { data_dir: null, canvas: { grid: true } },
    data_dir: { active: '/home/you/.local/share/morgan', next: '/home/you/.local/share/morgan', source: 'default', restart_required: false, store_exists_at_next: true },
    revision: 'r1',
  }
}

/** The sample library: the shop of docs/design.md, "Sample data".  Times are relative to now, so "edited 2h ago" reads the same every day. */
export function sampleSeed(now = Date.now()): Required<FakeCoreSeed> {
  const board = (board_id: string, title: string, node_count: number, age: number, extra: Partial<BoardInfo> = {}): BoardInfo => ({
    board_id, title, pinned: false, archived_at: null, node_count, updated_at: now - age, ...extra,
  })
  const doc = (content_id: string, title: string, age: number, boards: string[], extra: Partial<KnowledgeItem> = {}): KnowledgeItem => ({
    content_id, kind: 'doc', title, updated_at: now - age, archived_at: null, tags: [],
    placements: boards.map((board_id, index) => ({ board_id, node_id: `${content_id}-${index}` })), ...extra,
  })
  return {
    boards: [
      board('b-launch', 'Summer sale launch', 14, 12 * MINUTE, { pinned: true }),
      board('b-returns', 'Returns and exchanges flow', 9, 3 * HOUR),
      board('b-checkout', 'Checkout redesign', 6, 2 * DAY),
      board('b-peak', 'Peak season retro', 3, 9 * DAY),
      board('b-old', 'Spike: wishlist sync', 5, 30 * DAY, { archived_at: now - 20 * DAY }),
    ],
    tags: [
      { id: 't-catalog', path: 'catalog' },
      { id: 't-pricing', path: 'catalog/pricing' },
      { id: 't-inventory', path: 'catalog/inventory' },
      { id: 't-design', path: 'design' },
      { id: 't-team', path: 'team' },
    ],
    items: [
      doc('c-launch', 'Launch checklist', 12 * MINUTE, ['b-launch']),
      doc('c-returns', 'Returns policy', 3 * HOUR, ['b-returns', 'b-launch']),
      doc('c-glossary', 'Glossary', DAY, ['b-returns']),
      doc('c-checkout', 'Checkout steps', 2 * DAY, ['b-checkout']),
      doc('c-draft', 'Gift card idea', 4 * DAY, []),
      doc('c-peak', 'Peak season notes', 9 * DAY, ['b-peak']),
      doc('c-archived', 'Wishlist sync spike', 30 * DAY, ['b-old'], { archived_at: now - 20 * DAY }),
    ],
    itemTags: [
      { target_id: 'b-launch', tag_id: 't-pricing' },
      { target_id: 'b-returns', tag_id: 't-inventory' },
      { target_id: 'b-checkout', tag_id: 't-design' },
      { target_id: 'c-launch', tag_id: 't-pricing' },
      { target_id: 'c-returns', tag_id: 't-inventory' },
      { target_id: 'c-returns', tag_id: 't-catalog' },
      { target_id: 'c-checkout', tag_id: 't-design' },
    ],
    settings: defaultSettings(),
    writers: [],
    conflicts: [],
    sessions: [],
    boardRecords: {},
    boardOps: [],
    contents: {},
  }
}

const clone = <T>(value: T): T => structuredClone(value)

let store: Store = { ...clone(sampleSeed()), changeSeq: 1 }

/** Starts the next story from the sample library, with `seed` replacing the parts it names. */
export function resetFakeCore(seed: FakeCoreSeed = {}): void {
  const boardOps = clone(seed.boardOps ?? [])
  store = { ...clone(sampleSeed()), ...clone(seed), boardOps, changeSeq: Math.max(1, ...boardOps.map((op) => op.seq)) }
}

/** Content docs for `open_board_records`, for a story whose loader builds them (they need the Automerge WASM). */
export function seedFakeContents(contents: Record<string, string>): void {
  store.contents = contents
}

const touch = () => { store.changeSeq += 1 }

/** The records of a board as of `atSeq`: its base records with every op up to that seq applied, as the core replays them. */
function recordsAt(boardId: string, atSeq = Infinity): RecordSnapshot {
  const records: RecordSnapshot = clone(store.boardRecords[boardId] ?? {})
  for (const op of store.boardOps) {
    if (op.boardId === boardId && op.seq <= atSeq) applyToRecords(records, op)
  }
  return records
}

/** Applies one op's `set` to records in place; `null` unsets a field. */
function applyToRecords(records: RecordSnapshot, op: Pick<Op, 'recordId' | 'recordType' | 'set'>): void {
  const record = (records[op.recordId] ??= { type: op.recordType })
  for (const [field, value] of Object.entries(op.set)) {
    if (value === null) delete record[field]
    else record[field] = value
  }
}

/** A board's records as `open_board_records` returns them; content docs are not faked. */
function openRecords(boardId: string, atSeq?: number) {
  const seq = atSeq ?? store.changeSeq
  return { boardId, records: recordsAt(boardId, seq), contents: store.contents, cursor: seq }
}

/** Writes a batch as one op per record patch, `prev` taken from the records as they stand (the core's rule). */
function writeBatch(boardId: string, batchId: string, patches: Patch[], message: string | null = null): { seqFirst: number; seqLast: number } {
  const current = recordsAt(boardId)
  const seqFirst = store.changeSeq + 1
  for (const patch of patches) {
    const prev = Object.fromEntries(Object.keys(patch.set).map((field) => [field, current[patch.recordId]?.[field] ?? null]))
    touch()
    const op: StoredOp = { boardId, seq: store.changeSeq, recordId: patch.recordId, recordType: patch.recordType, set: patch.set, prev, batchId, actor: 'w-maya', message, ts: Date.now() }
    store.boardOps.push(op)
    applyToRecords(current, op)
  }
  return { seqFirst, seqLast: store.changeSeq }
}
const tagRef = (id: string): TagRef => {
  const tag = store.tags.find((candidate) => candidate.id === id)
  if (!tag) throw new Error(`tag ${id} does not exist`)
  return tag
}
const tagsOf = (targetId: string): TagRef[] =>
  store.itemTags.filter((row) => row.target_id === targetId).map((row) => tagRef(row.tag_id)).toSorted((a, b) => a.path.localeCompare(b.path))
const withTags = (item: KnowledgeItem): KnowledgeItem => ({ ...item, tags: tagsOf(item.content_id) })
const board = (id: string): BoardInfo => {
  const found = store.boards.find((candidate) => candidate.board_id === id)
  if (!found) throw new Error(`board ${id} does not exist`)
  return found
}
const bump = (info: BoardInfo, change: Partial<BoardInfo>): BoardInfo => {
  Object.assign(info, change, { updated_at: Date.now() })
  touch()
  return { ...info }
}

function tagsTree(): TagNode[] {
  const direct = (id: string) => store.itemTags.filter((row) => row.tag_id === id).length
  const build = (parent: string | null): TagNode[] =>
    store.tags
      .filter((tag) => (tag.path.includes('/') ? tag.path.slice(0, tag.path.lastIndexOf('/')) : null) === parent)
      .toSorted((a, b) => a.path.localeCompare(b.path))
      .map((tag) => {
        const children = build(tag.path)
        const count = direct(tag.id)
        return { id: tag.id, name: tag.path.slice(tag.path.lastIndexOf('/') + 1), path: tag.path, count, total: count + children.reduce((sum, child) => sum + child.total, 0), children }
      })
  return build(null)
}

function untaggedBoards(): TaggedItem[] {
  return store.boards
    .filter((info) => info.archived_at === null && !store.itemTags.some((row) => row.target_id === info.board_id))
    .map((info) => ({ target_id: info.board_id, target_kind: 'board' as const, title: info.title }))
}

function search(query: KnowledgeQuery = {}): KnowledgeItem[] {
  const text = query.text?.trim().toLowerCase()
  const wanted = new Set(query.tag_ids ?? [])
  const paths = [...wanted].map((id) => tagRef(id).path)
  return store.items
    .map(withTags)
    .filter((item) => (query.kind ? item.kind === query.kind : true))
    .filter((item) => (query.archived ? item.archived_at !== null : item.archived_at === null))
    .filter((item) => (text ? item.title.toLowerCase().includes(text) : true))
    .filter((item) => paths.every((path) => item.tags.some((tag) => tag.path === path || tag.path.startsWith(`${path}/`))))
    .filter((item) => (query.board_id ? item.placements.some((placement) => placement.board_id === query.board_id) : true))
    .filter((item) => (query.unplaced ? item.placements.length === 0 : true))
    .toSorted((a, b) => b.updated_at - a.updated_at)
    .slice(0, query.limit ?? 200)
}

function updateSettings(update: SettingsUpdate): SettingsState {
  const current = store.settings
  const dataDir = update.data_dir === undefined ? current.settings.data_dir : update.data_dir
  if (dataDir !== null && !dataDir.startsWith('/')) throw new Error('The data folder must be an absolute path.')
  const next = dataDir ?? current.data_dir.active
  store.settings = {
    ...current,
    settings: { data_dir: dataDir, canvas: { grid: update.canvas_grid ?? current.settings.canvas.grid } },
    data_dir: { ...current.data_dir, next, source: dataDir === null ? 'default' : 'config', restart_required: next !== current.data_dir.active },
    revision: `r${Number(current.revision.slice(1)) + 1}`,
  }
  return store.settings
}

type Args = Record<string, unknown>
type Handler = (args: Args) => unknown

const text = (value: unknown) => String(value)

const handlers: Record<string, Handler> = {
  // Boards
  latest_change_seq: () => store.changeSeq,
  list_boards: () => store.boards.map((info) => ({ ...info })),
  create_board: ({ title }) => {
    const created: BoardInfo = { board_id: `b-${crypto.randomUUID()}`, title: text(title), pinned: false, archived_at: null, node_count: 0, updated_at: Date.now() }
    store.boards.push(created)
    touch()
    return { ...created }
  },
  rename_board: ({ boardId, title }) => bump(board(text(boardId)), { title: text(title) }),
  set_board_pinned: ({ boardId, pinned }) => bump(board(text(boardId)), { pinned: pinned === true }),
  set_board_archived: ({ boardId, archived }) => bump(board(text(boardId)), { archived_at: archived === true ? Date.now() : null }),
  duplicate_board: ({ boardId }) => {
    const source = board(text(boardId))
    const copy: BoardInfo = { ...source, board_id: `b-${crypto.randomUUID()}`, title: `${source.title} copy`, pinned: false, archived_at: null, updated_at: Date.now() }
    store.boards.push(copy)
    touch()
    return { ...copy }
  },
  removed_items: () => [],
  other_board_count: () => 1,
  board_counts: () => store.items.filter((item) => item.placements.length > 0).map((item) => ({ content_id: item.content_id, boards: new Set(item.placements.map((placement) => placement.board_id)).size })),
  // Content docs live in the story's replicas; nothing is stored.
  save_changes: () => null,
  poll_board_changes: ({ boardId, cursor }) => ({
    cursor: store.changeSeq,
    docs: [],
    ops: store.boardOps.filter((op) => op.boardId === text(boardId) && op.seq > Number(cursor)).map(({ boardId: _board, ...op }) => op),
  }),
  open_board_records: ({ boardId, atSeq }) => openRecords(text(boardId), atSeq === undefined ? undefined : Number(atSeq)),
  // The launch board: the first board listed.
  open_default_board: () => openRecords(board(store.boards[0]?.board_id ?? '').board_id),
  write_board_ops: ({ boardId, batchId, ops }) => writeBatch(text(boardId), text(batchId), ops as Patch[]),
  board_history: ({ boardId, before }) =>
    historyPage(store.boardOps.filter((op) => op.boardId === text(boardId)), { before: before == null ? undefined : Number(before), sessions: store.sessions }),
  restore_board_version: ({ boardId, atSeq }) => {
    const patches = restorePatches(recordsAt(text(boardId), Number(atSeq)), recordsAt(text(boardId)), Date.now())
    return patches.length === 0 ? null : writeBatch(text(boardId), crypto.randomUUID(), patches, `${RESTORE_MESSAGE}${Number(atSeq)}`)
  },
  read_doc_presence: () => [],
  publish_doc_presence: () => null,
  // Tags
  tags_tree: tagsTree,
  tags_of: ({ targetId }) => tagsOf(text(targetId)),
  untagged_items: untaggedBoards,
  item_tags: () => store.itemTags.map((row) => ({ target_id: row.target_id, ...tagRef(row.tag_id) })).toSorted((a, b) => a.target_id.localeCompare(b.target_id) || a.path.localeCompare(b.path)),
  create_tag: ({ parentId, name }) => {
    const parent = parentId === null ? null : tagRef(text(parentId)).path
    const id = `t-${crypto.randomUUID()}`
    store.tags.push({ id, path: parent === null ? text(name) : `${parent}/${text(name)}` })
    touch()
    return id
  },
  apply_tag: ({ targetId, tagId }) => {
    if (!store.itemTags.some((row) => row.target_id === targetId && row.tag_id === tagId)) store.itemTags.push({ target_id: text(targetId), tag_id: text(tagId) })
    touch()
    return null
  },
  remove_tag: ({ targetId, tagId }) => {
    store.itemTags = store.itemTags.filter((row) => !(row.target_id === targetId && row.tag_id === tagId))
    touch()
    return null
  },
  // Knowledge
  knowledge: ({ query }) => search(query as KnowledgeQuery),
  place_content: ({ boardId, contentId }) => {
    const item = store.items.find((candidate) => candidate.content_id === contentId)
    if (!item) throw new Error(`content ${text(contentId)} does not exist`)
    const placed = { board_id: text(boardId), node_id: `${item.content_id}-${item.placements.length}` }
    item.placements.push(placed)
    touch()
    return { ...placed, content_id: item.content_id }
  },
  // Settings
  read_settings: () => store.settings,
  update_settings: ({ update }) => updateSettings(update as SettingsUpdate),
  poll_settings: ({ revision }) => (store.settings.revision === revision ? null : store.settings),
  // Terminals (#182): Jun works in ~/code/storefront; a folder outside the sample machine is refused.
  terminal_defaults: () => ({ folder: '/home/jun/code/storefront' }),
  create_terminal: ({ folder, cols, rows }) => {
    const path = text(folder).replace(/^~(?=\/|$)/, '/home/jun')
    if (!path.startsWith('/home/jun')) throw new Error(`${path} is not a folder on this machine`)
    return { id: `terminal-${crypto.randomUUID()}`, folder: path, title: path.split('/').filter(Boolean).at(-1) ?? path, cols: Number(cols), rows: Number(rows), state: 'new' }
  },
  session_summaries: ({ ids }) => store.sessions.filter((session) => Array.isArray(ids) && ids.includes(session.id)),
  session_turns: () => [],
  turn_changes: ({ sessionId, turn }) => ({ session_id: text(sessionId), turn: Number(turn), items: [] }),
  revert_turn: ({ sessionId, turn }) => ({ session_id: text(sessionId), turn: Number(turn), reverted: [], skipped: [] }),
  active_writers: () => store.writers,
  doc_conflicts: ({ docId }) => store.conflicts.filter((conflict) => conflict.doc_id === docId),
  keep_both_versions: () => null,
  dismiss_conflict: () => null,
}

/** Stories run the screens as the app does inside Tauri. */
export const coreAvailable = () => true

export async function invokeCore<T>(command: string, args: Args = {}): Promise<T> {
  const handler = handlers[command]
  if (!handler) throw new Error(`Storybook fake core: "${command}" is not faked. Add it to src/stories/fakeTransport.ts.`)
  return clone(handler(args)) as T
}

/** Core streams are not faked: the stream closes at once, so a screen shows its idle state. */
export function subscribeCore(_command: string, _args: Args, _onMessage: (message: unknown) => void, onClose: (error?: unknown) => void): Unsubscribe {
  queueMicrotask(() => onClose())
  return () => {}
}
