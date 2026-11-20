import * as A from '@automerge/automerge'
import { describe, expect, it } from 'vitest'
import { contentTitle, readNodes, type BoardDoc, type ContentDoc } from './model'

const node = (over: Record<string, unknown> = {}) => ({
  kind: 'postit',
  content_id: 'c1',
  x: 10,
  y: 20,
  w: 180,
  h: 150,
  mode: 'minimized',
  z: 'a0',
  ...over,
})

function boardWith(nodes: Record<string, unknown>): A.Doc<BoardDoc> {
  return A.load<BoardDoc>(A.save(A.from({ meta: { title: 'b' }, nodes, connections: {} } as never)))
}

describe('readNodes', () => {
  it('returns nodes in z order, ids from the map keys', () => {
    const doc = boardWith({ top: node({ z: 'a1' }), bottom: node({ z: 'a0', kind: 'doc', w: 290, h: 230 }) })
    expect(readNodes(doc).map((n) => [n.id, n.kind])).toEqual([
      ['bottom', 'doc'],
      ['top', 'postit'],
    ])
    expect(readNodes(doc)[1]).toMatchObject({ contentId: 'c1', x: 10, y: 20, w: 180, h: 150, mode: 'minimized' })
  })

  it('skips malformed nodes instead of failing the whole board', () => {
    const doc = boardWith({ ok: node(), bad: node({ kind: 'spaceship' }), worse: { x: 1 } })
    expect(readNodes(doc).map((n) => n.id)).toEqual(['ok'])
  })

  it('reads scalar strings from core-created replicas', () => {
    const scalar = (value: string) => new A.ImmutableString(value)
    const doc = boardWith({ node: node({ kind: scalar('postit'), content_id: scalar('c1'), mode: scalar('minimized'), z: scalar('a0') }) })
    expect(readNodes(doc)[0]).toMatchObject({ kind: 'postit', contentId: 'c1', mode: 'minimized', z: 'a0' })
  })
})

describe('contentTitle', () => {
  it('uses a doc title and a post-it first line', () => {
    const doc = A.from<ContentDoc>({ kind: 'doc', title: 'Getting started' })
    const postit = A.from<ContentDoc>({ kind: 'postit', text: 'First line\nsecond' })
    expect(contentTitle(doc)).toBe('Getting started')
    expect(contentTitle(postit)).toBe('First line')
  })

  it('reads scalar kinds from core-created content', () => {
    const doc = A.from({ kind: new A.ImmutableString('doc'), title: 'Title' }) as unknown as A.Doc<ContentDoc>
    expect(contentTitle(doc)).toBe('Title')
  })
})
