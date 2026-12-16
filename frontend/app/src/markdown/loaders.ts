/**
 * KaTeX and Mermaid load only when the first note needs them, so opening the app stays as fast as before.
 * Both come from the app's own bundle: no network.
 */
import type { NoteColor } from '@morgan/protocol'

import { MERMAID_MAX, MERMAID_MS, pictureOf } from './blocks'
import type { Picture } from './blocks'
import { mermaidTheme } from './theme'

/** Draws one formula to HTML; throws on a syntax error. */
export type RenderMath = (source: string) => string

export async function loadKatex(): Promise<RenderMath> {
  const [{ default: katex }] = await Promise.all([import('katex'), import('katex/dist/katex.min.css')])
  return (source) => katex.renderToString(source, {
    displayMode: true, throwOnError: true, trust: false, strict: 'ignore', maxSize: 50, maxExpand: 500, output: 'htmlAndMathml',
  })
}

let counter = 0

/** Draws one diagram in the note's colour; throws on a syntax error or after {@link MERMAID_MS}. */
export async function drawMermaid(input: { source: string; color: NoteColor }): Promise<Picture> {
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', htmlLabels: false, maxTextSize: MERMAID_MAX, theme: 'base',
    themeVariables: mermaidTheme(input.color), flowchart: { htmlLabels: false }, fontFamily: 'ui-sans-serif, system-ui, sans-serif',
  })
  counter += 1
  const id = `morgan-mermaid-${counter}`
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), MERMAID_MS) })
  try {
    const { svg } = await Promise.race([mermaid.render(id, input.source), late])
    return pictureOf(svg)
  } finally {
    clearTimeout(timer)
    // A failed render can leave its scratch element behind.
    document.getElementById(`d${id}`)?.remove()
  }
}
