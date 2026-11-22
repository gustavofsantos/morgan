import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { createActor } from 'xstate'
import { beforeAll, describe, expect, it } from 'vitest'
import { addThread, commentMachine, readThreads, replyThread, resolveThread } from './threads'
import { scalar, type ContentDoc } from './content'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

describe('document comments', () => {
  it('preserves captured context when quoted text disappears and supports replies and resolve', () => {
    let doc = A.from<ContentDoc>({ kind: scalar('doc'), threads: {}, blocks: { b: { order: scalar('a0'), type: scalar('paragraph'), text: 'Stoneware mugs ship in pairs' } } })
    let id = ''
    doc = A.change(doc, (draft) => { id = addThread(draft, { document: 'doc', block: 'b', quote: 'mugs' }, { label: 'Text', location: 'Title', excerpt: 'Stoneware mugs ship in pairs' }, 'Maya: do they ship in pairs?') })
    doc = A.change(doc, (draft) => replyThread(draft, id, 'Priya: yes, boxed in pairs'))
    expect(readThreads(doc)[0].messages.map((message) => message.body)).toEqual(['Maya: do they ship in pairs?', 'Priya: yes, boxed in pairs'])
    doc = A.change(doc, (draft) => { A.updateText(draft, ['blocks', 'b', 'text'], 'Stoneware jugs ship in pairs'); resolveThread(draft, id, true) })
    expect(readThreads(doc)[0]).toMatchObject({ targetMissing: true, resolved: true, context: { excerpt: 'Stoneware mugs ship in pairs' } })
  })
  it('steps back through a thread, the panel, and then focus', () => {
    const actor = createActor(commentMachine).start()
    actor.send({ type: 'OPEN' })
    actor.send({ type: 'THREAD', id: 't' })
    actor.send({ type: 'ESCAPE' })
    expect(actor.getSnapshot().matches('idle')).toBe(true)
    actor.send({ type: 'ESCAPE' })
    expect(actor.getSnapshot().matches('closed')).toBe(true)
  })
})

it('keeps concurrent threads created on different peers of a new document', () => {
  const base = A.from<ContentDoc>({ kind: scalar('doc'), threads: {}, blocks: {} })
  const left = A.change(A.clone(base), (draft) => { addThread(draft, { document: 'doc' }, { label: 'Document', location: 'Title', excerpt: 'Title' }, 'Left') })
  const right = A.change(A.clone(base), (draft) => { addThread(draft, { document: 'doc' }, { label: 'Document', location: 'Title', excerpt: 'Title' }, 'Right') })
  expect(readThreads(A.merge(left, right)).map((thread) => thread.messages[0].body).toSorted()).toEqual(['Left', 'Right'])
})
