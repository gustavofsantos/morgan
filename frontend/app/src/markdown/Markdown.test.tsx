import { createMemoryClient, Morgan } from '@morgan/client'
import type { Board, NoteColor } from '@morgan/protocol'
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createActor, fromPromise } from 'xstate'
import { afterEach, describe, expect, it } from 'vitest'

import { Inline, InlineTitle } from './Inline'
import { MarkdownContext } from './context'
import { markdownMachine } from './machine'
import type { MarkdownActor } from './machine'
import { Markdown } from './Markdown'

afterEach(cleanup)

const svg = 'data:image/svg+xml,x'

/** A markdown actor whose drawings and equations are instant: the real ones need a browser. */
function actorOf(morgan = new Morgan(createMemoryClient([]))): MarkdownActor {
  const machine = markdownMachine.provide({
    actors: {
      draw: fromPromise(async ({ input }: { input: { source: string; key: string; color: NoteColor } }) => {
        if (input.source.includes('ruim')) throw new Error('Parse error on line 2:\nruim')
        return { src: svg, width: 200, height: 100 }
      }),
      loadMath: fromPromise(async () => (source: string) => {
        if (source.includes('\\nada')) throw new Error('Undefined control sequence: \\nada')
        return `<span class="katex">${source}</span>`
      }),
    },
  })
  return createActor(machine, { input: { morgan } }).start()
}

function shown(node: ReactNode, actor = actorOf()) {
  render(<MarkdownContext value={actor}>{node}</MarkdownContext>)
  return actor
}

describe('Markdown', () => {
  it('reads the first line as the title and each line as its own line', () => {
    const { container } = render(<Markdown text={'# Política de **devoluções**\nprimeira\nsegunda\n\n\nlonge'} color="yellow" />)
    expect(container.querySelector('.md-title')?.textContent).toBe('Política de devoluções')
    expect(container.querySelector('.md-title strong')?.textContent).toBe('devoluções')
    expect([...container.querySelectorAll('.md > p')].map((p) => p.textContent)).toEqual(['primeira', 'segunda', '', '', 'longe'])
  })

  it('draws lists, checkboxes, tables, quotes and code without colours', () => {
    const text = 'Checklist\n- [x] feito\n- [ ] falta\n1. um\n> citação\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst a = 1\n```'
    const { container } = render(<Markdown text={text} color="green" />)
    const boxes = container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')
    expect([...boxes].map((box) => box.checked)).toEqual([true, false])
    expect(boxes[0].disabled).toBe(true)
    expect(container.querySelector('ol li')?.textContent).toBe('um')
    expect(container.querySelector('blockquote')?.textContent).toContain('citação')
    expect(container.querySelector('.md-table td')?.textContent).toBe('1')
    expect(container.querySelector('.md-code')?.textContent).toBe('const a = 1')
    expect(container.querySelector('.md-code span')).toBeNull()
  })

  it('shows HTML as written and headings as bold lines', () => {
    const { container } = render(<Markdown text={'Nota\n<b>não</b> é HTML\n## Seção'} color="yellow" />)
    expect(container.querySelector('.md b:not(.md-title)')).toBeNull()
    expect(container.textContent).toContain('<b>não</b> é HTML')
    expect(container.querySelector('.md-heading')?.textContent).toBe('Seção')
    expect(container.querySelector('h2')).toBeNull()
  })

  it('opens http(s) links in the browser and keeps other schemes as text', () => {
    const actor = shown(<Markdown text={'Links\n[política](https://loja.com/p)\nhttps://loja.com/devolucoes\n[x](javascript:alert(1))'} color="yellow" />)
    const sent: string[] = []
    actor.subscribe(() => undefined)
    const original = actor.send.bind(actor)
    actor.send = (event) => { if (event.type === 'follow') sent.push(event.url); original(event) }
    fireEvent.click(screen.getByText('política'))
    fireEvent.click(screen.getByText('loja.com/devolucoes'))
    expect(sent).toEqual(['https://loja.com/p', 'https://loja.com/devolucoes'])
    expect(screen.getByText('x').closest('a')).toBeNull()
  })

  it('shows a morgan:// address as the title of what it points at', async () => {
    const client = createMemoryClient([{ title: 'Fluxo de devoluções e trocas' }])
    const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
    const note = { text: 'Política de devoluções\n30 dias', color: 'yellow' as const, x: 0, y: 0, w: 260, h: 64 }
    const { value } = (await client.request({ cmd: 'createNote', args: { board: board.id, note } })) as { value: { id: string } }
    const uri = `morgan://note/${value.id}`
    shown(<Markdown text={`Ver\n${uri}\n[a política](${uri})`} color="yellow" />, actorOf(new Morgan(client)))
    expect(screen.getByText(uri)).toBeTruthy()
    expect((await screen.findByText('Política de devoluções')).closest('a')?.getAttribute('href')).toBe(uri)
    expect(screen.getByText('a política').closest('a')?.getAttribute('href')).toBe(uri)
  })

  it('draws an equation once KaTeX loads, and says what is wrong with a bad one', async () => {
    shown(<Markdown text={'Margem\n```math\nm = \\frac{p - c}{p}\n```\n```math\n\\nada\n```'} color="yellow" />)
    expect(await screen.findByRole('math')).toBeTruthy()
    expect(screen.getByText('LaTeX: unknown command \\nada')).toBeTruthy()
  })

  it('draws a diagram, opens it in Expand and closes it with Esc', async () => {
    shown(<Markdown text={'Fluxo de troca\n```mermaid\nflowchart LR\n  a --> b\n```'} color="blue" />)
    expect(screen.getByText('Diagram · flowchart')).toBeTruthy()
    const img = await screen.findByAltText('Diagram: flowchart')
    expect(img.getAttribute('src')).toBe(svg)
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
    const dialog = screen.getByRole('dialog', { name: 'Expanded diagram: Fluxo de troca' })
    expect(dialog.textContent).toContain('Mermaid · flowchart')
    const body = dialog.querySelector('.md-zoom-body') as HTMLElement
    // happy-dom's wheel events carry no modifier keys: set ⌘ by hand.
    const wheel = createEvent.wheel(body, { deltaY: -100 })
    Object.defineProperty(wheel, 'metaKey', { value: true })
    fireEvent(body, wheel)
    expect(dialog.textContent).toContain('110%')
    fireEvent.wheel(body, { deltaY: -100 })
    expect(dialog.textContent).toContain('110%')
    fireEvent.pointerDown(body, { clientX: 10, clientY: 10 })
    fireEvent.pointerMove(body, { clientX: 5, clientY: 5 })
    fireEvent.pointerUp(body)
    fireEvent.pointerMove(body, { clientX: 1, clientY: 1 })
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows a diagram that fails as its source, with the line marked', async () => {
    shown(<Markdown text={'Fluxo\n```mermaid\nflowchart LR\n  ruim\n```'} color="yellow" />)
    expect(await screen.findByText('Diagram has an error on line 2. Showing the source.')).toBeTruthy()
    expect(document.querySelector('.md-error-line.marked')?.textContent).toContain('ruim')
  })

  it('takes a heading from elsewhere: an open card has no title line', () => {
    const { container } = render(<Markdown text={'primeira\nsegunda'} color="yellow" heading="Cartão" />)
    expect(container.querySelector('.md-title')).toBeNull()
    expect(container.querySelectorAll('.md > p')).toHaveLength(2)
  })
})

describe('Inline', () => {
  it('keeps the inline marks and makes each block a chip', () => {
    const text = '**prazo** e `código`\n- [ ] item\n- outro\n\n| a |\n|---|\n| 1 |\n\n```mermaid\nsequenceDiagram\n```\n```math\nx\n```\n---\n[link](https://loja.com)'
    const { container } = render(<Inline text={text} />)
    expect(container.querySelector('strong')?.textContent).toBe('prazo')
    expect([...container.querySelectorAll('.md-chip')].map((chip) => chip.textContent)).toEqual(['Table', 'Diagram · sequence', 'Equation'])
    expect(container.textContent).toContain('☐ item')
    expect(container.textContent).toContain('• outro')
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('input')).toBeNull()
    expect(container.querySelector('.md-link')?.textContent).toBe('link')
  })

  it('draws a title small, without its heading mark', () => {
    const { container } = render(<InlineTitle text="## Política de _devoluções_" />)
    expect(container.textContent).toBe('Política de devoluções')
    expect(container.querySelector('em')).toBeTruthy()
  })
})
