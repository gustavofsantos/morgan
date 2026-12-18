import type { Addendum, Author } from '@morgan/protocol'

import { plainTitle } from '../markdown/plain'
import { ago } from '../ui/time'

/** A piece of an addendum's text: plain, or an http(s) link. */
export type Segment = { kind: 'text'; text: string } | { kind: 'link'; url: string; label: string }

const LINK = /https?:\/\/[^\s<>"]+/g
/** Punctuation that ends a sentence, not the link. */
const TRAILING = /[).,;:!?'\]]+$/

/** Only http:// and https:// become links; a branch name or anything else stays plain text. */
export function segments(text: string): Segment[] {
  const parts: Segment[] = []
  let last = 0
  for (const match of text.matchAll(LINK)) {
    const url = match[0].replace(TRAILING, '')
    const start = match.index
    if (start > last) parts.push({ kind: 'text', text: text.slice(last, start) })
    parts.push({ kind: 'link', url, label: url.replace(/^https?:\/\//, '') })
    last = start + url.length
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) })
  return parts
}

/** "You", or the agent's name as its MCP connection gave it. */
export const authorName = (author: Author) => (author.kind === 'person' ? 'You' : author.name)

/** The sheets' hover: "3 addenda · last by Claude Code, 2 h ago". */
export function sheetsTitle(addenda: Addendum[], now?: number): string {
  const last = addenda.at(-1)
  const count = addenda.length === 1 ? '1 addendum' : `${addenda.length} addenda`
  if (last == null) return count
  const who = last.author.kind === 'person' ? 'you' : last.author.name
  return `${count} · last by ${who}, ${ago(last.createdAt, now)}`
}

/** How many sheets a collapsed note shows: one per addendum, three at most. */
export const SHEETS_MAX = 3
export const sheetCount = (addenda: Addendum[]) => Math.min(addenda.length, SHEETS_MAX)

/** The notice when an agent added addenda to a note. */
export function addedNotice(agent: string, count: number, noteText: string): string {
  const title = plainTitle(noteText)
  const what = count === 1 ? '1 addendum' : `${count} addenda`
  return `${agent} added ${what} to ${title === '' ? 'an untitled note' : title}`
}
