import type { MemoryClient } from '@morgan/client'
import { createSample } from '@morgan/client'
import type { BoardContent, Diagram } from '@morgan/protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NotationPanel } from './NotationPanel'

afterEach(cleanup)

/** The sample's "Fluxo de devoluções" diagram, as the client stores it. */
async function returnsDiagram(): Promise<{ client: MemoryClient; diagram: Diagram }> {
  const { client, returns } = await createSample()
  const content = (await client.request({ cmd: 'openBoard', args: { board: returns.id } })) as BoardContent
  return { client, diagram: content.diagrams[0] }
}

describe('NotationPanel', () => {
  it('changes the arrow of a connection type from its menu', async () => {
    const { diagram } = await returnsDiagram()
    const onChange = vi.fn()
    const edge = diagram.notation.edgeTypes[0]
    render(<NotationPanel diagram={diagram} usage={{}} onChange={onChange} onRename={vi.fn()} onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('combobox', { name: `Seta de ${edge.name}` }))
    const option = await screen.findByRole('option', { name: 'Nos dois lados' })
    fireEvent.pointerDown(option)
    fireEvent.click(option)

    expect(onChange).toHaveBeenCalledWith({ op: 'updateEdgeType', edge_type: edge.id, arrow: 'dois_lados' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })
})
