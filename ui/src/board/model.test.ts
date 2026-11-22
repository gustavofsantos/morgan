import * as A from '@automerge/automerge'
import { describe, expect, it } from 'vitest'
import { boardTitle, contentTitle, readNodes, scalar, type BoardDoc, type ContentDoc } from './model'

// String fields as the core writes them: scalars, which JS loads as ImmutableString.
const node = (over: Record<string, unknown> = {}) => ({
  kind: scalar('postit'),
  content_id: scalar('c1'),
  x: 10,
  y: 20,
  w: 180,
  h: 150,
  mode: scalar('minimized'),
  z: scalar('a0'),
  ...over,
})

function boardWith(nodes: Record<string, unknown>): A.Doc<BoardDoc> {
  return A.load<BoardDoc>(A.save(A.from({ meta: { title: 'b' }, nodes, connections: {} } as never)))
}

describe('readNodes', () => {
  it('returns nodes in z order, ids from the map keys', () => {
    const doc = boardWith({ top: node({ z: scalar('a1') }), bottom: node({ z: scalar('a0'), kind: scalar('doc'), w: 290, h: 230 }) })
    expect(readNodes(doc).map((n) => [n.id, n.kind])).toEqual([
      ['bottom', 'doc'],
      ['top', 'postit'],
    ])
    expect(readNodes(doc)[1]).toMatchObject({ contentId: 'c1', x: 10, y: 20, w: 180, h: 150, mode: 'minimized' })
  })

  it('also reads string fields written as Text by other writers', () => {
    const doc = boardWith({ plain: { ...node(), kind: 'doc', mode: 'expanded', z: 'a0', content_id: 'c2' } })
    expect(readNodes(doc)[0]).toMatchObject({ kind: 'doc', mode: 'expanded', contentId: 'c2' })
  })

  it('reads the board title scalar', () => {
    const doc = A.from<BoardDoc>({ meta: { title: scalar('My board') }, nodes: {}, connections: {} })
    expect(boardTitle(doc)).toBe('My board')
  })

  it('skips malformed nodes instead of failing the whole board', () => {
    const doc = boardWith({ ok: node(), bad: node({ kind: 'spaceship' }), worse: { x: 1 } })
    expect(readNodes(doc).map((n) => n.id)).toEqual(['ok'])
  })
})

describe('contentTitle', () => {
  it('uses a doc title and a post-it first line', () => {
    const doc = A.from<ContentDoc>({ kind: scalar('doc'), title: 'Launch checklist' })
    const postit = A.from<ContentDoc>({ kind: scalar('postit'), text: 'First line\nsecond' })
    expect(contentTitle(doc)).toBe('Launch checklist')
    expect(contentTitle(postit)).toBe('First line')
  })
})
