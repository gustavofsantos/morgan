// Pure rules for the tag autocomplete: what the list shows for a typed query. No DOM, no core.
import type { TagNode, TagRef } from './core'

/** One row of the autocomplete: an existing tag, or the row that creates the typed path. */
export type TagOption = { kind: 'tag'; tag: TagRef } | { kind: 'create'; path: string }

export const MAX_OPTIONS = 8

/** Trims each segment and drops empty ones: `" Ledger / posting/ "` becomes `Ledger/posting`. */
export function normalizePath(query: string): string {
  return query
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join('/')
}

/** Every active tag of the tree, parents before children. */
export function flattenTree(tree: readonly TagNode[]): TagRef[] {
  return tree.flatMap((node) => [{ id: node.id, path: node.path }, ...flattenTree(node.children)])
}

/** Rank: exact path, then path prefix, then a segment that starts with the query, then any match. */
function rank(path: string, needle: string): number {
  const lower = path.toLowerCase()
  if (lower === needle) return 0
  if (lower.startsWith(needle)) return 1
  if (lower.split('/').some((segment) => segment.startsWith(needle))) return 2
  return 3
}

/**
 * The autocomplete rows for `query`. Matches any part of a tag's path (so `post` finds
 * `ledger/posting`), skips tags already applied, and offers a create row only when no tag has
 * exactly that path. With an empty query it lists the unapplied tags and never offers a create row.
 * `allowCreate: false` (a merge target) never offers one.
 */
export function tagOptions(
  query: string,
  tags: readonly TagRef[],
  applied: readonly string[],
  allowCreate = true,
): TagOption[] {
  const path = normalizePath(query)
  const appliedIds = new Set(applied)
  if (!path) {
    return tags
      .filter((tag) => !appliedIds.has(tag.id))
      .toSorted((a, b) => a.path.localeCompare(b.path))
      .slice(0, MAX_OPTIONS)
      .map((tag): TagOption => ({ kind: 'tag', tag }))
  }
  const needle = path.toLowerCase()
  const exists = !allowCreate || tags.some((tag) => tag.path.toLowerCase() === needle)
  // The create row takes one of the MAX_OPTIONS rows when it is shown.
  const matches = tags
    .filter((tag) => !appliedIds.has(tag.id) && tag.path.toLowerCase().includes(needle))
    .toSorted((a, b) => rank(a.path, needle) - rank(b.path, needle) || a.path.localeCompare(b.path))
    .slice(0, exists ? MAX_OPTIONS : MAX_OPTIONS - 1)
    .map((tag): TagOption => ({ kind: 'tag', tag }))
  return exists ? matches : [...matches, { kind: 'create', path }]
}
