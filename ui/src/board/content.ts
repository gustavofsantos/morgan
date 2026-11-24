// Read side of content docs (documents and post-its), which stay Automerge docs. Mirrors
// crates/morgan-core/src/board.rs: keep field names and defaults in sync with it.
//
// String fields that are not editable text (`kind`, block `order` and `type`) are Automerge scalar
// strings. The core reads only scalars there, and JS loads them as `ImmutableString`. A plain JS
// string would be written as collaborative Text instead, so writes must go through `scalar()`.
import { ImmutableString, isImmutableString } from '@automerge/automerge/slim'

/** A string field value to write: stored as a scalar the core can read. */
export const scalar = (value: string): ImmutableString => new ImmutableString(value)

/** A scalar string field as read from a doc (or Text, from older or foreign writers). */
export function readString(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (isImmutableString(value)) return value.val
  return undefined
}

/** What a content doc is. A session node has no content doc, so content code takes this type. */
export type ContentKind = 'doc' | 'postit' | 'todo'

/** `kind` is a scalar (`scalar('doc')`); `title` (doc, todo list) and `text` (post-it) are Text. */
export type ContentDoc = {
  kind?: unknown
  title?: string
  text?: string
  created_at?: number
  /** Doc body, keyed by block id; see doc/blocks.ts. Absent on docs from before blocks existed. */
  blocks?: Record<string, unknown>
  tag_ids?: string[]
  threads?: Record<string, unknown>
  /** A todo list's items, keyed by item id; see todo/items.ts. */
  items?: Record<string, unknown>
  /** Set when the content is archived (a deleted note); ms since the Unix epoch. */
  archived_at?: number
}

const isContentKind = (v: unknown): v is ContentKind => v === 'doc' || v === 'postit' || v === 'todo'

export function contentKind(doc: ContentDoc | undefined): ContentKind | undefined {
  const kind = readString(doc?.kind)
  return isContentKind(kind) ? kind : undefined
}

/** Doc title, or a post-it's first line. */
export function contentTitle(doc: ContentDoc | undefined): string {
  const kind = contentKind(doc)
  if (!doc || !kind) return ''
  const text = kind === 'postit' ? doc.text : doc.title
  return (text ?? '').split('\n', 1)[0]
}

/** Full post-it text (empty for docs). */
export function postitText(doc: ContentDoc | undefined): string {
  return contentKind(doc) === 'postit' ? (doc?.text ?? '') : ''
}
