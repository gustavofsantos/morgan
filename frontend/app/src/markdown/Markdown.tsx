import type { NoteColor } from '@morgan/protocol'
import { useSelector } from '@xstate/react'
import { memo, useCallback, useMemo } from 'react'
import type { ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { CodeBlock, MathBlock, MermaidBlock } from './Blocks'
import { useMarkdownActor } from './context'
import { remarkNote } from './remark'
import { fenceOf, keepUrl, labelOf, shortUrl, splitTitle } from './text'

const plugins = [remarkGfm, remarkNote]

/** A morgan:// link written as its own address shows the title of what it points at. */
function AddressLink({ uri, children }: { uri: string; children: ReactNode }) {
  const actor = useMarkdownActor()
  const bare = labelOf(children) === uri
  const title = useSelector(actor ?? undefined, (snapshot) => snapshot?.context.titles[uri] ?? null)
  const ask = useCallback((element: HTMLElement | null) => {
    if (element != null && bare) actor?.send({ type: 'title', uri })
  }, [actor, bare, uri])
  return (
    <a ref={ask} href={uri} className="md-link address"
      onClick={(event) => { event.preventDefault(); actor?.send({ type: 'follow', url: uri }) }}>
      {bare ? title ?? uri : children}
    </a>
  )
}

/** A link: http(s) opens the browser, morgan:// goes to the item in Morgan; anything else is text. */
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const actor = useMarkdownActor()
  if (href == null || href === '') return <span>{children}</span>
  if (href.startsWith('morgan://')) return <AddressLink uri={href}>{children}</AddressLink>
  return (
    <a href={href} className="md-link" title={href}
      onClick={(event) => { event.preventDefault(); actor?.send({ type: 'follow', url: href }) }}>
      {labelOf(children) === href ? shortUrl(href) : children}
    </a>
  )
}

/** How each piece of a note is drawn. Headings are bold lines, images their words: a note is not a document. */
function noteComponents(color: NoteColor, title: string): Components {
  const heading = ({ children }: { children?: ReactNode }) => <p className="md-heading">{children}</p>
  return {
    h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading,
    a: ({ href, children }) => <Link href={href}>{children}</Link>,
    img: ({ alt }) => <span>{alt}</span>,
    table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
    pre: ({ node }) => {
      const { lang, source } = fenceOf(node)
      if (lang === 'mermaid') return <MermaidBlock source={source} color={color} title={title} />
      if (lang === 'math') return <MathBlock source={source} />
      return <CodeBlock source={source} />
    },
  }
}

/** The title line: its inline marks drawn, block marks read as text. */
const INLINE = ['p', 'strong', 'em', 'del', 'code', 'a', 'br']

const titleComponents: Components = { p: ({ children }) => children, a: ({ href, children }) => <Link href={href}>{children}</Link> }

function Title({ text }: { text: string }) {
  return (
    <b className="md-title">
      <ReactMarkdown remarkPlugins={plugins} allowedElements={INLINE} unwrapDisallowed urlTransform={keepUrl}
        components={titleComponents}>
        {text}
      </ReactMarkdown>
    </b>
  )
}

interface Props {
  text: string
  color: NoteColor
  /** Set when the title lives elsewhere (an open card's body): the text is all body, and this names its diagrams. */
  heading?: string
}

/**
 * A note's text drawn as Markdown: its first line the title, ```mermaid blocks as diagrams, ```math blocks
 * as equations. The text itself stays as it was written; this is only how it shows.
 */
function MarkdownText({ text, color, heading }: Props) {
  const { title, body } = heading == null ? splitTitle(text) : { title: null, body: text }
  const named = heading ?? title ?? ''
  const components = useMemo(() => noteComponents(color, named), [color, named])
  return (
    <div className="note-text md">
      {title == null ? null : <Title text={title} />}
      <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={keepUrl}>{body}</ReactMarkdown>
    </div>
  )
}

export const Markdown = memo(MarkdownText)
