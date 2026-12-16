import { memo } from 'react'
import type { ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { mermaidKind } from './blocks'
import { remarkNote } from './remark'
import { fenceOf, keepUrl, labelOf, shortUrl } from './text'

const plugins = [remarkGfm, remarkNote]

/** What a block shows when there is no room to draw it: its kind, in a chip. */
export function chipOf(lang: string, source: string): string {
  if (lang === 'mermaid') return `Diagrama · ${mermaidKind(source)}`
  if (lang === 'math') return 'Equação'
  return 'Código'
}

const line = ({ children }: { children?: ReactNode }) => <span className="md-line">{children}</span>

/**
 * Small places (a closed card, a diagram's member) show only the inline marks; each block becomes a chip
 * and nothing is a live link, since the whole card is the button that opens it.
 */
const components: Components = {
  p: line, h1: line, h2: line, h3: line, h4: line, h5: line, h6: line, blockquote: line,
  ul: ({ children }) => <>{children}</>,
  ol: ({ children }) => <>{children}</>,
  li: ({ className, children }) => <span className="md-line">{className === 'task-list-item' ? null : '• '}{children}</span>,
  // A card is a button: a checkbox in it is drawn, never a field.
  input: ({ checked }) => <>{checked === true ? '☑' : '☐'}</>,
  a: ({ href, children }) => <span className="md-link">{href != null && labelOf(children) === href ? shortUrl(href) : children}</span>,
  img: ({ alt }) => <>{alt}</>,
  hr: () => null,
  section: () => null,
  table: () => <span className="md-chip">Tabela</span>,
  pre: ({ node }) => {
    const { lang, source } = fenceOf(node)
    return <span className="md-chip">{chipOf(lang, source)}</span>
  },
}

function InlineText({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={keepUrl}>{text}</ReactMarkdown>
}

/** A text drawn small: inline marks only, a chip for each diagram or equation. */
export const Inline = memo(InlineText)

const TITLE = ['p', 'strong', 'em', 'del', 'code', 'a']

const titleComponents: Components = { p: ({ children }) => <>{children}</>, a: components.a }

function InlineTitleText({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={plugins} allowedElements={TITLE} unwrapDisallowed urlTransform={keepUrl}
      components={titleComponents}>
      {text.replace(/^\s{0,3}#{1,6}\s+/, '')}
    </ReactMarkdown>
  )
}

/** A title drawn small: its inline marks, no links. */
export const InlineTitle = memo(InlineTitleText)
