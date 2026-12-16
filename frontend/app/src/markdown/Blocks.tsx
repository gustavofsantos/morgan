import type { NoteColor } from '@morgan/protocol'
import { useSelector } from '@xstate/react'
import { useCallback, useState } from 'react'

import type { Failure } from './blocks'
import { drawKey, mermaidKind } from './blocks'
import { useMarkdownActor } from './context'
import { renderMath } from './text'
import { Zoom } from './Zoom'

/** A block that failed: the short message, then the source with the line it points at marked. */
export function BlockError({ failure, source }: { failure: Failure; source: string }) {
  return (
    <div className="md-error" title={failure.detail === '' ? undefined : failure.detail}>
      <p className="md-error-message">{failure.message}</p>
      <pre className="md-error-source">
        {source.split('\n').map((line, index) => (
          <span key={index} className={index + 1 === failure.line ? 'md-error-line marked' : 'md-error-line'}>{line}{'\n'}</span>
        ))}
      </pre>
    </div>
  )
}

/** A ```math block: the equation, drawn by KaTeX once it has loaded; until then, its source. */
export function MathBlock({ source }: { source: string }) {
  const actor = useMarkdownActor()
  const render = useSelector(actor ?? undefined, (snapshot) => snapshot?.context.math ?? null)
  const failed = useSelector(actor ?? undefined, (snapshot) => snapshot?.context.mathFailed ?? false)
  const ask = useCallback((element: HTMLElement | null) => {
    if (element != null) actor?.send({ type: 'needMath' })
  }, [actor])
  if (failed) return <BlockError failure={{ message: 'Não deu para carregar as equações.', line: null, detail: '' }} source={source} />
  if (render == null) return <pre ref={ask} className="md-math pending" aria-label="Equação">{source}</pre>
  const out = renderMath(render, source)
  if ('failure' in out) return <BlockError failure={out.failure} source={source} />
  // KaTeX's own markup, with trust off: no links, no styles of the note's author.
  return <div className="md-math" role="math" aria-label={source} dangerouslySetInnerHTML={{ __html: out.html }} />
}

/** A ```mermaid block: the diagram as an image, fitted to the note's width, with Ampliar on hover. */
export function MermaidBlock({ source, color, title }: { source: string; color: NoteColor; title: string }) {
  const actor = useMarkdownActor()
  const key = drawKey(source, color)
  const drawn = useSelector(actor ?? undefined, (snapshot) => snapshot?.context.drawn[key])
  const [zoomed, setZoomed] = useState(false)
  const kind = mermaidKind(source)
  const ask = useCallback((element: HTMLElement | null) => {
    if (element != null) actor?.send({ type: 'draw', source, color })
  }, [actor, source, color])
  if (drawn == null) return <div ref={ask} className="md-diagram pending">Diagrama · {kind}</div>
  if ('failure' in drawn) return <BlockError failure={drawn.failure} source={source} />
  const { picture } = drawn
  return (
    <figure className="md-diagram">
      <img src={picture.src} alt={`Diagrama: ${kind}`} width={picture.width} height={picture.height} draggable={false} />
      <button type="button" className="md-zoom-open" onClick={() => setZoomed(true)}>Ampliar</button>
      {zoomed ? <Zoom picture={picture} heading={{ title: title === '' ? 'Diagrama' : title, kind }} onClose={() => setZoomed(false)} /> : null}
    </figure>
  )
}

/** Any other fenced block: mono, without syntax colours. */
export const CodeBlock = ({ source }: { source: string }) => <pre className="md-code"><code>{source}</code></pre>
