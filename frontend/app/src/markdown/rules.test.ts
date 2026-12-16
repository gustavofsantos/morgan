import { describe, expect, it } from 'vitest'

import {
  drawKey, hasDiagram, mathFailure, mermaidFailure, mermaidKind, mermaidType, pictureOf, tooLong,
} from './blocks'
import { chipOf } from './Inline'
import { plain, plainLines, plainTitle } from './plain'
import { fenceOf, keepUrl, labelOf, renderMath, shortUrl, splitTitle } from './text'
import { mermaidTheme, mix } from './theme'
import { zoomed } from './Zoom'

describe('blocks', () => {
  it('reads a diagram type past front matter and comments', () => {
    expect(mermaidType('---\ntitle: x\n---\n%% nota\nflowchart LR\n  a --> b')).toBe('flowchart')
    expect(mermaidType('')).toBe('')
    expect(mermaidKind('sequenceDiagram\n  a->>b: oi')).toBe('sequência')
    expect(mermaidKind('graph TD')).toBe('fluxograma')
    expect(mermaidKind('sankey-beta')).toBe('diagrama')
  })

  it('knows when a note holds a diagram', () => {
    expect(hasDiagram('Fluxo\n```mermaid\nflowchart LR\n```')).toBe(true)
    expect(hasDiagram('Fluxo\n~~~ mermaid\nflowchart LR\n~~~')).toBe(true)
    expect(hasDiagram('Fórmula\n```math\nx^2\n```')).toBe(false)
    expect(hasDiagram('mermaid sem cerca')).toBe(false)
  })

  it('says why Mermaid failed, in Portuguese', () => {
    expect(mermaidFailure(new Error('timeout'), '').message).toContain('demorou demais')
    const unknown = mermaidFailure(new Error('No diagram type detected matching given configuration for text: foo'), 'flowchat LR')
    expect(unknown.message).toContain('“flowchat”')
    expect(unknown.line).toBe(1)
    expect(mermaidFailure(new Error('Parse error on line 3:\n...'), 'a\nb\nc')).toMatchObject({ message: 'Mermaid não entendeu a linha 3.', line: 3 })
    expect(mermaidFailure(new Error('Parse error on line 3:\n...'), 'flowchart LR\n  pedido --> ')).toMatchObject({ line: 2 })
    expect(mermaidFailure('strange', 'x')).toEqual({ message: 'Mermaid não entendeu este diagrama.', line: null, detail: 'strange' })
    expect(tooLong('x'.repeat(25_000)).message).toContain('25 mil caracteres')
  })

  it('says why KaTeX failed, in Portuguese', () => {
    expect(mathFailure(new Error("KaTeX parse error: Expected '}', got 'EOF'")).message).toBe('LaTeX: falta fechar uma chave }')
    expect(mathFailure(new Error('KaTeX parse error: Undefined control sequence: \\fracc at position 1')).message)
      .toBe('LaTeX: não conheço o comando \\fracc')
    expect(mathFailure(new Error('other')).message).toBe('LaTeX: não consegui ler esta equação')
  })

  it('turns an SVG into an image with its own size', () => {
    const picture = pictureOf('<svg id="d" width="100%" viewBox="0 -8 240.5 120" xmlns="http://www.w3.org/2000/svg"></svg>')
    expect(picture).toMatchObject({ width: 241, height: 120 })
    expect(decodeURIComponent(picture.src)).toContain('<svg width="241" height="120" id="d" viewBox')
    expect(pictureOf('<svg></svg>')).toMatchObject({ width: 300, height: 150 })
    expect(drawKey('a', 'blue')).not.toBe(drawKey('a', 'yellow'))
  })
})

describe('plain', () => {
  it('reads a line without its marks', () => {
    expect(plain('## **Prazo** de _troca_')).toBe('Prazo de troca')
    expect(plain('- [x] `make check` com [docs](https://x.y)')).toBe('make check com docs')
    expect(plain('1. ~~velho~~ novo')).toBe('velho novo')
    expect(plain('> citação')).toBe('citação')
    expect(plain('snake_case_fica')).toBe('snake_case_fica')
  })

  it('leaves out fences and what is inside them', () => {
    expect(plainLines('Fluxo\n```mermaid\nflowchart LR\n```\ndepois')).toEqual(['Fluxo', 'depois'])
    expect(plainTitle('\n# Política de **devoluções**\nresto')).toBe('Política de devoluções')
    expect(plainTitle('```math\nx\n```')).toBe('')
  })
})

describe('text', () => {
  it('reads the first line as the title, as notes always did', () => {
    expect(splitTitle('Uma linha só')).toEqual({ title: null, body: 'Uma linha só' })
    expect(splitTitle('# Título\ncorpo')).toEqual({ title: 'Título', body: 'corpo' })
    expect(splitTitle('```math\nx\n```').title).toBeNull()
    expect(splitTitle('| a | b |\n|---|---|\n| 1 | 2 |').title).toBeNull()
    expect(splitTitle('\nsegunda').title).toBeNull()
  })

  it('keeps only http(s) and morgan:// links', () => {
    expect(keepUrl('https://loja.com')).toBe('https://loja.com')
    expect(keepUrl('morgan://note/1')).toBe('morgan://note/1')
    expect(keepUrl('javascript:alert(1)')).toBe('')
    expect(keepUrl('file:///etc/passwd')).toBe('')
    expect(shortUrl('https://loja.com/devolucoes')).toBe('loja.com/devolucoes')
    expect(labelOf('a')).toBe('a')
    expect(labelOf(['a'])).toBe('a')
    expect(labelOf(['a', 'b'])).toBeNull()
  })

  it('reads a fence from the tree react-markdown hands over', () => {
    const code = { type: 'element' as const, tagName: 'code', properties: { className: ['language-math'] }, children: [{ type: 'text' as const, value: 'x^2\n' }] }
    expect(fenceOf({ type: 'element', tagName: 'pre', properties: {}, children: [code] })).toEqual({ lang: 'math', source: 'x^2' })
    expect(fenceOf({ type: 'element', tagName: 'pre', properties: {}, children: [{ type: 'text', value: 'solto' }] }))
      .toEqual({ lang: '', source: 'solto' })
    expect(fenceOf(undefined)).toEqual({ lang: '', source: '' })
  })

  it('draws each equation once', () => {
    let calls = 0
    const render = (source: string) => {
      calls += 1
      if (source === 'bad') throw new Error('Undefined control sequence: \\bad')
      return `<span>${source}</span>`
    }
    expect(renderMath(render, 'x')).toEqual({ html: '<span>x</span>' })
    expect(renderMath(render, 'x')).toEqual({ html: '<span>x</span>' })
    expect(renderMath(render, 'bad')).toMatchObject({ failure: { message: 'LaTeX: não conheço o comando \\bad' } })
    expect(calls).toBe(2)
  })
})

describe('chips, theme and zoom', () => {
  it('names each block in a chip', () => {
    expect(chipOf('mermaid', 'flowchart LR')).toBe('Diagrama · fluxograma')
    expect(chipOf('math', 'x')).toBe('Equação')
    expect(chipOf('ts', 'x')).toBe('Código')
  })

  it('takes the diagram colours from the note', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    const yellow = mermaidTheme('yellow')
    expect(yellow.primaryColor).not.toBe(mermaidTheme('blue').primaryColor)
  })

  it('zooms by notches, within limits', () => {
    expect(zoomed(1, -1)).toBe(1.1)
    expect(zoomed(1, 1)).toBe(0.91)
    expect(zoomed(4, -1)).toBe(4)
    expect(zoomed(0.25, 1)).toBe(0.25)
  })
})
