import type { Addendum } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { reduce } from './reduce'
import { addedNotice, authorName, segments, sheetCount, sheetsTitle } from './text'
import type { AddendaContext } from './types'

const addendum = (text: string, author: Addendum['author'] = { kind: 'person' }): Addendum => ({
  id: text, address: `morgan://addendum/${text}`, noteId: 'n', boardId: 'b', text, author, createdAt: 0, archivedAt: null,
})

describe('the text of an addendum', () => {
  it('makes only http(s) a link, without the scheme and the trailing punctuation', () => {
    expect(segments('PR https://github.com/loja/site/pull/42, branch feat/exportar-quadro')).toEqual([
      { kind: 'text', text: 'PR ' },
      { kind: 'link', url: 'https://github.com/loja/site/pull/42', label: 'github.com/loja/site/pull/42' },
      { kind: 'text', text: ', branch feat/exportar-quadro' },
    ])
    expect(segments('ftp://x e morgan://note/1')).toEqual([{ kind: 'text', text: 'ftp://x e morgan://note/1' }])
    expect(segments('http://a.b')).toEqual([{ kind: 'link', url: 'http://a.b', label: 'a.b' }])
  })

  it('names the author and sums the sheets up', () => {
    expect(authorName({ kind: 'person' })).toBe('Você')
    expect(authorName({ kind: 'agent', name: 'Gemini' })).toBe('Gemini')
    expect(sheetsTitle([])).toBe('0 adendos')
    expect(sheetsTitle([addendum('a')], 0)).toBe('1 adendo · último de você, agora')
    expect(sheetsTitle([addendum('a'), addendum('b', { kind: 'agent', name: 'Claude Code' })], 0)).toMatch(/^2 adendos · último de Claude Code, /)
    expect(sheetCount(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((text) => addendum(text)))).toBe(3)
    expect(sheetCount([addendum('a')])).toBe(1)
  })

  it('tells which agent added how many, on which note', () => {
    expect(addedNotice('Claude Code', 1, 'Política de devoluções\nPrazo de 30 dias')).toBe('Claude Code adicionou 1 adendo em Política de devoluções')
    expect(addedNotice('Gemini', 2, '')).toBe('Gemini adicionou 2 adendos em uma nota sem título')
  })
})

describe('the stacks', () => {
  const start: AddendaContext = { morgan: null as never, open: null, writing: null, fresh: [], queue: [] }
  const step = (ctx: AddendaContext, ...events: Parameters<typeof reduce>[1][]) =>
    events.reduce((at, event) => ({ ...at, ...reduce(at, event) }), ctx)

  it('opens one stack at a time and forgets what is new in it', () => {
    const ctx = step(start, { type: 'agentAdded', ids: ['x', 'y'], text: '', change: 'c' }, { type: 'agentAdded', ids: ['y'], text: '', change: 'd' })
    expect(ctx.fresh).toEqual(['x', 'y'])
    const open = step(ctx, { type: 'openStack', note: 'n', ids: ['x'] })
    expect([open.open, open.fresh]).toEqual(['n', ['y']])
    expect(step(open, { type: 'collapse', note: 'other' }).open).toBe('n')
    expect(step(open, { type: 'collapse', note: 'n' }).open).toBeNull()
    expect(step(open, { type: 'closeStack' }).open).toBeNull()
  })

  it('writes a strip: the trimmed text is queued, an empty one goes away', () => {
    const writing = step(start, { type: 'startAdd', note: 'n' }, { type: 'type', text: '  oi  ' })
    expect(writing.writing).toEqual({ note: 'n', text: '  oi  ' })
    expect(step(writing, { type: 'openStack', note: 'n', ids: [] }).writing).toEqual(writing.writing)
    expect(step(writing, { type: 'openStack', note: 'm', ids: [] }).writing).toBeNull()
    const added = step(writing, { type: 'submit' })
    expect([added.writing, added.queue, added.open]).toEqual([null, [{ op: 'add', note: 'n', text: 'oi' }], 'n'])
    expect(step(start, { type: 'startAdd', note: 'n' }, { type: 'submit' }).queue).toEqual([])
    expect(step(start, { type: 'submit' }, { type: 'type', text: 'x' })).toEqual(start)
    expect(step(writing, { type: 'cancel' }).writing).toBeNull()
  })

  it('queues removing, copying and opening a link', () => {
    const ctx = step(start, { type: 'remove', addendum: 'a' }, { type: 'copy', text: 't' }, { type: 'openLink', url: 'https://x' })
    expect(ctx.queue).toEqual([{ op: 'remove', addendum: 'a' }, { op: 'copy', text: 't' }, { op: 'open', url: 'https://x' }])
  })
})
