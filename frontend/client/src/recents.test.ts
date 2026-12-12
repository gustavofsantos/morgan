import { describe, expect, it } from 'vitest'

import { Morgan } from './client'
import { createMemoryClient } from './memory'

describe('recents', () => {
  it('lists the live notes the person wrote, latest first', async () => {
    const morgan = new Morgan(createMemoryClient([{ title: 'Ideias' }]))
    const [board] = await morgan.listBoards()
    const first = await morgan.createNote(board.id, { text: 'Um', x: 0, y: 0 })
    const second = await morgan.createNote(board.id, { text: 'Dois', x: 0, y: 0 })
    await morgan.updateNote(first.value.id, { text: 'Um de novo' })
    expect((await morgan.recents()).map((recent) => [recent.note.text, recent.boardTitle])).toEqual([['Um de novo', 'Ideias'], ['Dois', 'Ideias']])
    await morgan.archive(second.value.address)
    expect(await morgan.recents()).toHaveLength(1)
  })
})
