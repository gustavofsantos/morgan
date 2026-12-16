/** The blocks a note draws: ```mermaid diagrams and ```math equations, and what each one says when it fails. */

/** A diagram longer than this is not drawn: its source shows with a notice. */
export const MERMAID_MAX = 20_000
/** A diagram that takes longer than this to draw shows its source with a notice. */
export const MERMAID_MS = 3000
/** How many drawn diagrams stay in memory. */
export const DRAWN_MAX = 200
/** A note with a diagram grows up to this height (a note of text alone, up to GROW_MAX). */
export const GROW_DIAGRAM = 560

/** The Mermaid types that work, as the error for an unknown type lists them. */
export const MERMAID_TYPES = 'flowchart, sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram, gantt, pie, mindmap'

const KINDS: Record<string, string> = {
  flowchart: 'fluxograma', graph: 'fluxograma', sequenceDiagram: 'sequência', stateDiagram: 'estados',
  'stateDiagram-v2': 'estados', classDiagram: 'classes', erDiagram: 'entidades', gantt: 'gantt', pie: 'pizza',
  mindmap: 'mapa mental', journey: 'jornada', timeline: 'linha do tempo', gitGraph: 'git', quadrantChart: 'quadrante',
}

/** The first word of a diagram's source, past its front matter and comments: its type as Mermaid reads it. */
export function mermaidType(source: string): string {
  const lines = source.split('\n').map((line) => line.trim())
  let inFront = false
  for (const line of lines) {
    if (line === '---') inFront = !inFront
    else if (!inFront && line !== '' && !line.startsWith('%%')) return line.split(/\s/)[0]
  }
  return ''
}

/** The diagram's type in words, for the chip and the Ampliar header: "fluxograma". */
export function mermaidKind(source: string): string {
  return KINDS[mermaidType(source)] ?? 'diagrama'
}

/** A fenced block in a note's text: ```mermaid, ```math or any other code. */
const FENCE = /^\s*(`{3,}|~{3,})\s*(\w+)/m

/** True when the text holds a ```mermaid block, so the note may grow up to {@link GROW_DIAGRAM}. */
export function hasDiagram(text: string): boolean {
  return text.split('\n').some((line) => FENCE.exec(line)?.[2] === 'mermaid')
}

/** What a failed block says: a short message, the line it points at (1-based), and the original message. */
export interface Failure { message: string; line: number | null; detail: string }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A Mermaid failure in Portuguese, with the line it found when it says one. */
export function mermaidFailure(error: unknown, source: string): Failure {
  const detail = errorText(error)
  if (detail === 'timeout') return { message: 'O diagrama demorou demais para desenhar (mais de 3 s).', line: null, detail }
  if (/no diagram type detected/i.test(detail) || /unknown diagram/i.test(detail)) {
    return { message: `Mermaid não conhece o tipo “${mermaidType(source)}”. Tipos que funcionam: ${MERMAID_TYPES}.`, line: 1, detail }
  }
  const found = /line (\d+)/i.exec(detail)?.[1]
  if (found != null) {
    // At the end of the text Mermaid points one line past it: the last line is the one to fix.
    const line = Math.min(Number(found), source.split('\n').length)
    return { message: `Mermaid não entendeu a linha ${line}.`, line, detail }
  }
  return { message: 'Mermaid não entendeu este diagrama.', line: null, detail }
}

/** The notice for a diagram too long to draw. */
export function tooLong(source: string): Failure {
  const size = `${Math.round(source.length / 1000)} mil caracteres`
  return { message: `Diagrama grande demais para desenhar aqui: ${size}, o limite é 20 mil. A fonte continua na nota.`, line: null, detail: '' }
}

/** A KaTeX failure in Portuguese; the original message stays for the hover. */
export function mathFailure(error: unknown): Failure {
  const detail = errorText(error)
  if (/expected '}'/i.test(detail)) return { message: 'LaTeX: falta fechar uma chave }', line: null, detail }
  const command = /Undefined control sequence: (\\\w+)/.exec(detail)?.[1]
  if (command != null) return { message: `LaTeX: não conheço o comando ${command}`, line: null, detail }
  return { message: 'LaTeX: não consegui ler esta equação', line: null, detail }
}

/** A drawn SVG as an image: its address and its natural size, read from the viewBox. */
export interface Picture { src: string; width: number; height: number }

export function pictureOf(svg: string): Picture {
  const box = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg)
  const width = Math.ceil(Number(box?.[1] ?? 300))
  const height = Math.ceil(Number(box?.[2] ?? 150))
  // An image needs a size of its own: Mermaid draws at 100% of its container.
  const sized = svg.replace(/<svg([^>]*?)\swidth="[^"]*"/, '<svg$1').replace(/<svg/, `<svg width="${width}" height="${height}"`)
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`, width, height }
}

/** The key a drawing is kept under: the same source in another note colour draws again. */
export const drawKey = (source: string, color: string) => `${color}\n${source}`
