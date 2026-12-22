import type { Board, Note, SearchResults, Task } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { find, marks, noteTitle, request, rowsOf, words } from './rows'

const board = (id: string, title: string, layout: Board['layout'] = 'whiteboard'): Board =>
  ({ id, address: `morgan://board/${id}`, title, layout, statuses: [], prefix: '', createdAt: 1, openedAt: null, archivedAt: null })

const note = (id: string, boardId: string, text: string): Note => ({
  id, address: `morgan://note/${id}`, boardId, text, color: 'yellow', author: { kind: 'person' }, x: 0, y: 0, w: 260, h: 64,
  z: 1, diagram: null, nodeType: null, ownColor: null, createdAt: null, archivedAt: null, addenda: [],
})

const task = (id: string, boardId: string, title: string): Task => ({
  id, address: `morgan://task/${id}`, boardId, number: Number(id), key: `TAR-${id}`, title, description: '', status: 'doing', priority: 'none',
  assignee: null, threadId: null, order: 'i', author: { kind: 'person' }, createdAt: 0, statusAt: 0, closedAt: null, archivedAt: null, fromNote: null, run: null, comments: [],
})

const plano = board('p', 'Plano')
const boards = [plano, board('t', 'Tarefas', 'taskboard'), board('r', 'Retro'), board('x', 'Extra'), board('y', 'Mais um')]
const titles = (found: ReturnType<typeof find>) => found?.groups.map((group) => [group.name, group.rows.map((row) => row.title)])

describe('⌘K rows', () => {
  it('marks what matched, accents and case aside', () => {
    expect(marks('Política de devoluções', words('POLITICA devol'))).toEqual([[0, 8], [12, 17]])
    expect(marks('Plano', words('xyz'))).toEqual([])
  })

  it('reads a note as its first line and a piece of the rest', () => {
    expect(noteTitle({ text: 'Só uma linha' })).toBe('Só uma linha')
    expect(noteTitle({ text: 'Política\nPrazo de 30 dias\ncorridos' })).toBe('Política · Prazo de 30 dias corridos')
    expect(noteTitle({ text: `Longa\n${'a'.repeat(60)}` })).toBe(`Longa · ${'a'.repeat(48)}…`)
  })

  it('shows the matched line of a note, and tasks with their key and status', () => {
    expect(noteTitle({ text: 'Ideias\nMedir\nComparar devoluções' }, words('devol'))).toBe('Ideias · Comparar devoluções')
    const tasks = { ...board('t', 'Tarefas', 'taskboard'), statuses: [{ id: 'doing', name: 'Fazendo', category: 'started' as const }] }
    const found: SearchResults = { boards: [], notes: [], tasks: [{ task: task('1', 't', 'Revisar'), boardTitle: 'Tarefas' }] }
    const away = find('rev', found, { boards: [tasks], here: { board: null }, recents: [] })
    expect(titles(away)).toEqual([['Tasks', ['TAR-1 Revisar']]])
    expect(rowsOf(away!)[0]).toMatchObject({ icon: 'card', label: 'task', detail: 'in Tarefas · Fazendo', action: { kind: 'task', board: 't', task: '1' } })
    expect(rowsOf(find('rev', found, { boards: [tasks], here: { board: tasks }, recents: [] })!)[0].detail).toBe('Fazendo')
    expect(request({ kind: 'task', board: 't', task: '1' })).toEqual({ to: 'app', event: { type: 'open', id: 't', note: '1' } })
  })

  it('shows what was touched last and three commands when empty', () => {
    expect(titles(find('', null, { boards, here: { board: null }, recents: [] }))).toEqual([
      ['Recent', ['Plano', 'Tarefas', 'Retro', 'Extra']],
      ['Commands', ['New board', 'Settings']],
    ])
    const onBoard = find(' ', null, { boards: [], here: { board: plano }, recents: [] })
    expect(titles(onBoard)).toEqual([['Commands', ['New board', 'New note on this board', 'Settings']]])
  })

  it('mixes recent notes and cards with the boards, latest first', () => {
    const recent = { note: note('1', 'p', 'Política\nPrazo'), boardTitle: 'Plano', touchedAt: 9 }
    const found = find('', null, { boards: [plano], here: { board: plano }, recents: [recent] })!
    expect(titles(found)?.[0]).toEqual(['Recent', ['Política', 'Plano']])
    expect(rowsOf(found)[0]).toMatchObject({ icon: 'note', label: 'note', detail: 'in Plano' })
  })

  it('shows only commands after >', () => {
    const here = { board: board('t', 'Tarefas', 'taskboard') }
    const place = { boards, here, recents: [] }
    expect(titles(find('> ', null, place))).toEqual([
      ['Commands', ['New whiteboard', 'New kanban', 'Go to Home', 'Settings']],
    ])
    expect(titles(find('>kANBAN', null, place))).toEqual([['Commands', ['New kanban']]])
    expect(find('>zz', null, place)?.nothing).toBe('No command for “zz”.')
  })

  it('waits for the search, then groups this board first', () => {
    expect(find('pol', null, { boards, here: { board: null }, recents: [] })).toBeNull()
    const found: SearchResults = {
      boards: [board('a', 'Política A'), board('b', 'Política B'), board('c', 'Política C'), board('d', 'Política D')],
      notes: [
        { note: note('1', 'p', 'Política aqui'), boardTitle: 'Plano' },
        { note: note('2', 'r', 'Política lá'), boardTitle: 'Retro' },
      ],
      tasks: [],
    }
    const here = find('pol', found, { boards, here: { board: plano }, recents: [] })
    expect(titles(here)).toEqual([
      ['On this board', ['Política aqui']],
      ['Boards', ['Política A', 'Política B', 'Política C']],
      ['Notes', ['Política lá']],
    ])
    expect(rowsOf(here!).at(-1)?.detail).toBe('in Retro')
    expect(rowsOf(here!)[0].detail).toBeNull()
  })

  it('offers a note with the text when nothing matches on a whiteboard', () => {
    const none = { boards: [], notes: [], tasks: [] }
    const onBoard = find('xyzzy', none, { boards, here: { board: plano }, recents: [] })
    expect(onBoard?.nothing).toBe('Nothing for “xyzzy”.')
    expect(rowsOf(onBoard!).map((row) => row.action)).toEqual([{ kind: 'write', text: 'xyzzy' }])
    expect(find('xyzzy', none, { boards, here: { board: null }, recents: [] })).toEqual({ groups: [], nothing: 'Nothing for “xyzzy”.' })
  })

  it('turns a row into what the app or the board does', () => {
    expect(request({ kind: 'board', id: 'p' })).toEqual({ to: 'app', event: { type: 'open', id: 'p' } })
    expect(request({ kind: 'note', board: 'p', note: 'n' })).toEqual({ to: 'app', event: { type: 'open', id: 'p', note: 'n' } })
    expect(request({ kind: 'create', layout: 'taskboard' })).toEqual({ to: 'app', event: { type: 'create', layout: 'taskboard' } })
    expect(request({ kind: 'newBoard' })).toEqual({ to: 'app', event: { type: 'newBoard' } })
    expect(request({ kind: 'home' })).toEqual({ to: 'app', event: { type: 'home' } })
    expect(request({ kind: 'settings' })).toEqual({ to: 'app', event: { type: 'openSettings' } })
    expect(request({ kind: 'addNote' })).toEqual({ to: 'board', event: { type: 'addNote' } })
    expect(request({ kind: 'write', text: 'oi' })).toEqual({ to: 'board', event: { type: 'paste', text: 'oi' } })
  })
})

describe('a note that is only a block', () => {
  it('reads as what the block is, never as an empty row', () => {
    expect(noteTitle({ text: '```math\nx^2\n```' })).toBe('Equation')
    expect(noteTitle({ text: '```mermaid\nflowchart LR\n```' })).toBe('Diagram')
    expect(noteTitle({ text: '```\ncode\n```' })).toBe('Code')
  })
})
