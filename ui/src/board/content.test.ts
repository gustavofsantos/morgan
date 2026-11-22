import * as A from '@automerge/automerge'
import { describe, expect, it } from 'vitest'
import { contentKind, contentTitle, postitText, readString, scalar, type ContentDoc } from './content'

describe('content docs', () => {
  it('uses a doc title and a post-it first line', () => {
    const doc = A.from<ContentDoc>({ kind: scalar('doc'), title: 'Launch checklist' })
    const postit = A.from<ContentDoc>({ kind: scalar('postit'), text: 'First line\nsecond' })
    expect(contentTitle(doc)).toBe('Launch checklist')
    expect(contentTitle(postit)).toBe('First line')
    expect(postitText(postit)).toBe('First line\nsecond')
    expect(postitText(doc)).toBe('')
  })

  it('reads scalar and plain string kinds, and nothing from an unknown kind', () => {
    expect(contentKind(A.from<ContentDoc>({ kind: 'doc' }))).toBe('doc')
    expect(contentKind({ kind: 'sticker' })).toBeUndefined()
    expect(contentTitle(undefined)).toBe('')
    expect(readString(42)).toBeUndefined()
  })
})
