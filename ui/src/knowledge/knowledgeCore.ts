// The core calls behind Knowledge, and the pure helpers that shape what it shows. The query is the
// core's `knowledge` command: the same filters and results as the `knowledge.search` MCP tool.
import { listBoards, type BoardInfo } from '../board/core'
import type { TagNode, TagRef } from '../tags/core'
import { tagsTree } from '../tags/core'
import { flattenTree } from '../tags/tagOptions'
import { invokeCore } from '../transport'

export type KnowledgeKind = 'doc' | 'postit'

/** One active node showing an item. */
export type Placement = { board_id: string; node_id: string }

/** A doc or post-it, with its tags and where it sits. Field names follow the core (snake_case). */
export type KnowledgeItem = {
  content_id: string
  kind: KnowledgeKind
  title: string
  updated_at: number
  archived_at: number | null
  tags: TagRef[]
  placements: Placement[]
}

/** The core command's arguments, as `knowledge.search` takes them. */
export type KnowledgeQuery = {
  text?: string
  tag_ids?: string[]
  kind?: KnowledgeKind
  board_id?: string
  unplaced?: boolean
  archived?: boolean
  limit?: number
}

export const knowledge = (query: KnowledgeQuery) => invokeCore<KnowledgeItem[]>('knowledge', { query })

/** A node `placeContent` added. */
export type PlacedNode = { board_id: string; node_id: string; content_id: string }

/** Places an existing doc or post-it on a board: a new node for the same content, never a copy. */
export const placeContent = (boardId: string, contentId: string) =>
  invokeCore<PlacedNode>('place_content', { boardId, contentId })

export type PlacementFilter = { kind: 'any' } | { kind: 'board'; boardId: string } | { kind: 'unplaced' }

/** The screen's filters. They combine: one tag, one kind, one placement, archived, and text. */
export type KnowledgeFilters = {
  text: string
  tag: TagRef | null
  kind: KnowledgeKind | null
  placement: PlacementFilter
  archived: boolean
}

export const NO_FILTERS: KnowledgeFilters = { text: '', tag: null, kind: null, placement: { kind: 'any' }, archived: false }

export function toQuery(filters: KnowledgeFilters): KnowledgeQuery {
  const query: KnowledgeQuery = {}
  if (filters.text.trim() !== '') query.text = filters.text
  if (filters.tag) query.tag_ids = [filters.tag.id]
  if (filters.kind) query.kind = filters.kind
  if (filters.placement.kind === 'board') query.board_id = filters.placement.boardId
  if (filters.placement.kind === 'unplaced') query.unplaced = true
  if (filters.archived) query.archived = true
  return query
}

/** Whether anything narrows the list besides nothing at all. */
export const isFiltered = (filters: KnowledgeFilters) =>
  filters.text.trim() !== '' || filters.tag !== null || filters.kind !== null || filters.placement.kind !== 'any' || filters.archived

export type KnowledgeData = {
  /** What the filters match, best match first with text, otherwise most recent first. */
  items: KnowledgeItem[]
  /** Every active item, unfiltered, for the nav counts. */
  all: KnowledgeItem[]
  tags: TagNode[]
  boards: BoardInfo[]
  /** When this data was read, in ms since the Unix epoch. "edited …" is relative to it. */
  loadedAt: number
}

export const EMPTY_KNOWLEDGE: KnowledgeData = { items: [], all: [], tags: [], boards: [], loadedAt: 0 }

/**
 * Reads what the screen shows for `filters`. A tag or board that is gone (archived or merged away by
 * another writer) is dropped from the filters rather than failing every reload; the filters the
 * data was read with come back with it.
 */
export async function loadKnowledge(filters: KnowledgeFilters): Promise<{ data: KnowledgeData; filters: KnowledgeFilters }> {
  const [tags, boards] = await Promise.all([tagsTree(), listBoards()])
  let effective = filters
  if (filters.tag && !flattenTree(tags).some((tag) => tag.id === filters.tag?.id)) effective = { ...effective, tag: null }
  const placement = filters.placement
  if (placement.kind === 'board' && !boards.some((board) => board.board_id === placement.boardId)) {
    effective = { ...effective, placement: { kind: 'any' } }
  }
  const [items, all] = await Promise.all([knowledge(toQuery(effective)), knowledge({})])
  return { data: { items, all, tags, boards, loadedAt: Date.now() }, filters: effective }
}

/** Active items carrying `path` or a tag below it, each counted once. */
export function tagCount(all: readonly KnowledgeItem[], path: string): number {
  return all.filter((item) => item.tags.some((tag) => tag.path === path || tag.path.startsWith(`${path}/`))).length
}

export const kindCount = (all: readonly KnowledgeItem[], kind: KnowledgeKind) => all.filter((item) => item.kind === kind).length

export const unplacedCount = (all: readonly KnowledgeItem[]) => all.filter((item) => item.placements.length === 0).length

export const kindLabel = (kind: KnowledgeKind) => (kind === 'doc' ? 'Document' : 'Note')

/** The titles of the distinct boards an item sits on, in placement order. Unknown boards are skipped. */
export function boardsOf(item: KnowledgeItem, boards: readonly BoardInfo[]): BoardInfo[] {
  const seen = new Set<string>()
  const result: BoardInfo[] = []
  for (const placement of item.placements) {
    if (seen.has(placement.board_id)) continue
    seen.add(placement.board_id)
    const board = boards.find((candidate) => candidate.board_id === placement.board_id)
    if (board) result.push(board)
  }
  return result
}
