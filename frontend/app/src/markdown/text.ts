/** Pure rules for drawing a note's text: the title line, fenced blocks, link targets. */
import type { ExtraProps } from 'react-markdown'

import type { Failure } from './blocks'
import { mathFailure } from './blocks'
import type { RenderMath } from './loaders'

/** A note's text cut in two: the first line read as the title, and the rest as Markdown. */
export interface Parts { title: string | null; body: string }

const OPENS_FENCE = /^\s{0,3}(`{3,}|~{3,})/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const HEADING = /^\s{0,3}#{1,6}\s+/

/**
 * With more than one line, the first is the title, as notes always were; a `#` before it changes nothing.
 * A first line that opens a fenced block or heads a table belongs to the body.
 */
export function splitTitle(text: string): Parts {
  const cut = text.indexOf('\n')
  if (cut < 0) return { title: null, body: text }
  const first = text.slice(0, cut)
  const next = text.slice(cut + 1).split('\n')[0]
  if (OPENS_FENCE.test(first) || TABLE_RULE.test(next) || first.trim() === '') return { title: null, body: text }
  return { title: first.replace(HEADING, ''), body: text.slice(cut + 1) }
}

/** A fenced block as react-markdown hands it to `pre`: its language and its source. */
export interface Fence { lang: string; source: string }

type Hast = NonNullable<ExtraProps['node']>

function textOf(node: Hast['children'][number]): string {
  if (node.type === 'text') return node.value
  return 'children' in node ? node.children.map(textOf).join('') : ''
}

export function fenceOf(node: Hast | undefined): Fence {
  const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code')
  if (code?.type !== 'element') return { lang: '', source: node == null ? '' : node.children.map(textOf).join('') }
  const classes = code.properties.className
  const names = Array.isArray(classes) ? classes.map(String) : []
  const lang = names.find((name) => name.startsWith('language-'))?.slice('language-'.length) ?? ''
  return { lang, source: textOf(code).replace(/\n$/, '') }
}

/** Only these addresses stay links; any other scheme shows as text. */
export function keepUrl(url: string): string {
  return /^(https?:\/\/|morgan:\/\/)/i.test(url) ? url : ''
}

/** A link written as its own address shows without the scheme, as in the addenda: "loja.com/devolucoes". */
export const shortUrl = (url: string) => url.replace(/^https?:\/\//, '')

/** The words of a link, when they are one plain string. */
export function labelOf(children: unknown): string | null {
  if (typeof children === 'string') return children
  if (Array.isArray(children) && children.length === 1 && typeof children[0] === 'string') return children[0]
  return null
}

const drawnMath = new WeakMap<RenderMath, Map<string, MathOut>>()

/** An equation drawn, or why not. */
export type MathOut = { html: string } | { failure: Failure }

/** Draws one formula once: the same source again comes from the cache. */
export function renderMath(render: RenderMath, source: string): MathOut {
  const cache = drawnMath.get(render) ?? new Map<string, MathOut>()
  drawnMath.set(render, cache)
  const known = cache.get(source)
  if (known != null) return known
  let out: MathOut
  try {
    out = { html: render(source) }
  } catch (error) {
    out = { failure: mathFailure(error) }
  }
  if (cache.size > 500) cache.clear()
  cache.set(source, out)
  return out
}
