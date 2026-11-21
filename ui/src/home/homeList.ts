// What Home lists, in which order, and what each nav entry counts. Pure: no DOM, no core calls.
// Tag membership comes from `tagsOf` per board. A filter by a tag includes the tags below it,
// matching `tag_items` in the core: a tag counts as under `path` when its own path is `path` or
// starts with `path/`. Only boards count here; docs and post-its are not listed on Home.
import type { BoardInfo } from '../board/core'
import type { TagNode, TagRef } from '../tags/core'

/** Each board's direct tags, by board id. */
export type BoardTags = ReadonlyMap<string, readonly TagRef[]>

export type HomeData = {
  boards: readonly BoardInfo[]
  tags: readonly TagNode[]
  tagsByBoard: BoardTags
  /** Ids of active boards with no active tag (the core's `untagged_items`, boards only). */
  untagged: ReadonlySet<string>
  /** When this data was read, in ms since the Unix epoch. "edited …" is relative to it. */
  loadedAt: number
}

export type HomeFilter =
  | { kind: 'all' }
  | { kind: 'pinned' }
  | { kind: 'untagged' }
  | { kind: 'archived' }
  | { kind: 'tag'; tagId: string; path: string }

export const ALL_BOARDS: HomeFilter = { kind: 'all' }

const isActive = (board: BoardInfo) => board.archived_at === null

/** Pinned boards first, then the most recently changed. Ties keep the core's order. */
export function homeOrder(boards: readonly BoardInfo[]): BoardInfo[] {
  return boards.toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at - a.updated_at)
}

/** Whether a board carries `path` or a tag below it. */
function taggedUnder(boardTags: readonly TagRef[] | undefined, path: string): boolean {
  return (boardTags ?? []).some((tag) => tag.path === path || tag.path.startsWith(`${path}/`))
}

/** The boards one filter lists, in Home order. */
export function boardsFor(data: HomeData, filter: HomeFilter): BoardInfo[] {
  const matches = (board: BoardInfo): boolean => {
    switch (filter.kind) {
      case 'all':
        return isActive(board)
      case 'pinned':
        return isActive(board) && board.pinned
      case 'untagged':
        return isActive(board) && data.untagged.has(board.board_id)
      case 'archived':
        return !isActive(board)
      case 'tag':
        return isActive(board) && taggedUnder(data.tagsByBoard.get(board.board_id), filter.path)
    }
  }
  return homeOrder(data.boards.filter(matches))
}

/** Active boards with `path` or a tag below it. The nav's `#` count for a tag. */
export function tagCount(data: HomeData, path: string): number {
  return data.boards.filter((board) => isActive(board) && taggedUnder(data.tagsByBoard.get(board.board_id), path)).length
}

/** A tag tree row, with its depth. Children of a collapsed tag are left out. */
export type TagRow = { node: TagNode; depth: number; expanded: boolean }

export function flattenTags(nodes: readonly TagNode[], collapsed: ReadonlySet<string>, depth = 0): TagRow[] {
  return nodes.flatMap((node) => {
    const expanded = !collapsed.has(node.id)
    const row: TagRow = { node, depth, expanded }
    return expanded && node.children.length > 0 ? [row, ...flattenTags(node.children, collapsed, depth + 1)] : [row]
  })
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "edited …" text for a change time in ms. `now` is passed in so the result is testable. */
export function editedAgo(updatedAt: number, now: number): string {
  const age = now - updatedAt
  if (age < MINUTE) return 'edited just now'
  if (age < HOUR) return `edited ${Math.floor(age / MINUTE)} min ago`
  if (age < DAY) return `edited ${Math.floor(age / HOUR)} h ago`
  if (age < 2 * DAY) return 'edited yesterday'
  if (age < 7 * DAY) return `edited ${Math.floor(age / DAY)} days ago`
  if (age < 14 * DAY) return 'edited last week'
  return `edited ${Math.floor(age / (7 * DAY))} weeks ago`
}
