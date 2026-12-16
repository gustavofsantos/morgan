import type { Board, BoardContent, Settings } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { createSample, SAMPLE_AGENT } from './sample'

describe('the sample shop', () => {
  it('has the three boards, the summer board first', async () => {
    const { client } = await createSample()
    const boards = (await client.request({ cmd: 'listBoards' })) as Board[]
    expect(boards.map((board) => board.title)).toEqual([
      'Lançamento da liquidação de verão', 'Fluxo de devoluções e trocas', 'Tarefas da liquidação',
    ])
  })

  it('draws every colour on the summer board, with lines and the agent note', async () => {
    const { client, summer, notes } = await createSample()
    const content = (await client.request({ cmd: 'openBoard', args: { board: summer.id } })) as BoardContent
    expect(new Set(content.notes.map((note) => note.color)).size).toBe(7)
    expect(content.lines).toHaveLength(3)
    expect(notes.agent.author).toEqual({ kind: 'agent', name: SAMPLE_AGENT })
  })

  it('fills every column of the taskboard, with a card sent from the summer board', async () => {
    const { client, tasks, summer } = await createSample()
    const content = (await client.request({ cmd: 'openBoard', args: { board: tasks.id } })) as BoardContent
    expect(new Set(content.notes.map((note) => note.column))).toEqual(new Set(['maybe', 'doing', 'done', 'later']))
    const sent = content.notes.find((note) => note.originBoardId === summer.id)
    expect(sent?.column).toBe('maybe')
    const settings = (await client.request({ cmd: 'settings' })) as Settings
    expect(settings.agents.map((agent) => agent.name)).toEqual(['Gemini', SAMPLE_AGENT])
  })

  it('puts addenda of three authors on the return policy, seven on the stock note and one on the sent card', async () => {
    const { client, tasks: taskboard, notes } = await createSample()
    expect(notes.policy.addenda.map((addendum) => addendum.author)).toEqual([
      { kind: 'person' }, { kind: 'agent', name: SAMPLE_AGENT }, { kind: 'agent', name: 'Gemini' },
    ])
    expect(notes.policy.addenda.some((addendum) => addendum.text.includes('https://'))).toBe(true)
    expect(notes.stock.addenda).toHaveLength(7)
    const tasks = (await client.request({ cmd: 'openBoard', args: { board: taskboard.id } })) as BoardContent
    const sent = tasks.notes.find((card) => card.text === 'Avisar o atendimento sobre as trocas')
    expect(sent?.addenda.map((addendum) => addendum.text)).toEqual(['A Ana prefere receber por e-mail.'])
  })
})
