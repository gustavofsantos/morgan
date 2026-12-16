import { afterEach, describe, expect, it, vi } from 'vitest'

import { mathFailure } from './blocks'
import { drawMermaid, loadKatex } from './loaders'

function catchOf(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return null
}

// Mermaid measures text with the browser, which happy-dom does not have: these tests stand in for it.
const mermaid = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }))
vi.mock('mermaid', () => ({ default: mermaid }))

afterEach(() => {
  vi.useRealTimers()
  mermaid.render.mockReset()
})

describe('loaders', () => {
  it('loads KaTeX and draws an equation, throwing on a bad one', async () => {
    const render = await loadKatex()
    expect(render('m = \\frac{p - c}{p}')).toContain('katex')
    expect(() => render('\\frac{a')).toThrow(/expected '\}'/)
    expect(mathFailure(catchOf(() => render('\\frac{a'))).message).toBe('LaTeX: falta fechar uma chave }')
    expect(mathFailure(catchOf(() => render('\\fracc{a}{b}'))).message).toBe('LaTeX: não conheço o comando \\fracc')
    expect(render('\\href{https://x.y}{a}')).not.toContain('href="https://x.y"')
  })

  it('draws a diagram strictly, in the note colour', async () => {
    mermaid.render.mockResolvedValue({ svg: '<svg viewBox="0 0 120 60"></svg>' })
    const picture = await drawMermaid({ source: 'flowchart LR\n a --> b', color: 'blue' })
    expect(picture).toMatchObject({ width: 120, height: 60 })
    const options = mermaid.initialize.mock.lastCall?.[0]
    expect(options).toMatchObject({ securityLevel: 'strict', htmlLabels: false, startOnLoad: false, theme: 'base' })
  })

  it('removes what a failed drawing leaves behind', async () => {
    mermaid.render.mockImplementation(async (id: string) => {
      const scratch = document.createElement('div')
      scratch.id = `d${id}`
      document.body.append(scratch)
      throw new Error('Parse error on line 1')
    })
    await expect(drawMermaid({ source: 'ruim', color: 'yellow' })).rejects.toThrow('line 1')
    expect(document.querySelector('[id^="dmorgan-mermaid"]')).toBeNull()
  })

  it('gives up on a diagram that takes too long', async () => {
    vi.useFakeTimers()
    mermaid.render.mockReturnValue(new Promise(() => undefined))
    const drawing = drawMermaid({ source: 'flowchart LR', color: 'yellow' })
    const failed = expect(drawing).rejects.toThrow('timeout')
    await vi.advanceTimersByTimeAsync(3001)
    await failed
  })
})
