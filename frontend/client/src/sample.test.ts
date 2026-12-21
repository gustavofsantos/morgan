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

  it('fills every status of the taskboard but canceled, with a task made from a summer note and three with agents', async () => {
    const { client, tasks, notes } = await createSample()
    const content = (await client.request({ cmd: 'openBoard', args: { board: tasks.id } })) as BoardContent
    expect(content.board.prefix).toBe('TAR')
    expect(new Set(content.tasks.map((task) => task.status))).toEqual(new Set(['backlog', 'todo', 'in-progress', 'in-review', 'done']))
    const made = content.tasks.find((task) => task.fromNote != null)
    expect(made?.title).toBe('Avisar o atendimento sobre as trocas')
    expect(made?.status).toBe('todo')
    expect(notes.policy.boardId).not.toBe(tasks.id)
    expect(content.tasks.map((task) => task.run).filter((run) => run != null).toSorted()).toEqual(['needsYou', 'queued', 'review'])
    const settings = (await client.request({ cmd: 'settings' })) as Settings
    expect(settings.agents.map((agent) => agent.name)).toEqual(['Gemini', SAMPLE_AGENT, 'Textos'])
  })

  it('puts addenda of three authors on the return policy, seven on the stock note and one on the note made a task', async () => {
    const { client, summer, notes } = await createSample()
    expect(notes.policy.addenda.map((addendum) => addendum.author)).toEqual([
      { kind: 'person' }, { kind: 'agent', name: SAMPLE_AGENT }, { kind: 'agent', name: 'Gemini' },
    ])
    expect(notes.policy.addenda.some((addendum) => addendum.text.includes('https://'))).toBe(true)
    expect(notes.stock.addenda).toHaveLength(7)
    const board = (await client.request({ cmd: 'openBoard', args: { board: summer.id } })) as BoardContent
    const sent = board.notes.find((note) => note.text === 'Avisar o atendimento sobre as trocas')
    expect(sent?.addenda.map((addendum) => addendum.text)).toEqual(['A Ana prefere receber por e-mail.'])
  })
})
