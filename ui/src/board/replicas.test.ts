import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { fromBase64, toBase64 } from './base64'
import { contentKind, postitText, scalar, type ContentDoc } from './content'
import { loadReplicas } from './loadReplicas'
import { BoardReplicas } from './replicas'
import { uuidv7 } from './uuid'

vi.mock('./automerge', () => import('../test/automergeMock'))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

/** The content replicas of a board with one post-it. */
function loaded() {
  const contentId = uuidv7()
  const content = A.from<ContentDoc>({ kind: scalar('postit'), text: 'hello' })
  return { replicas: new BoardReplicas({ id: uuidv7(), contents: new Map([[contentId, content]]) }), contentId }
}

const setText = (text: string) => (doc: ContentDoc) => {
  doc.text = text
}

describe('content replicas', () => {
  it('has nothing pending right after load', () => {
    expect(loaded().replicas.pending()).toEqual([])
  })

  it('loads content docs from base64 saves, as the core sends them', async () => {
    const doc = A.from<ContentDoc>({ kind: scalar('doc'), title: 'Launch checklist' })
    const replicas = await loadReplicas('b-launch', { 'c-launch': toBase64(A.save(doc)) })
    expect(replicas.snapshot().id).toBe('b-launch')
    expect(replicas.snapshot().contents.get('c-launch')?.title).toBe('Launch checklist')
    expect(replicas.pending()).toEqual([])
  })

  it('creates a new doc with its blocks map and tag list, so peers never both create them lazily', () => {
    const { replicas } = loaded()
    const contentId = replicas.createContent({ kind: 'doc', text: 'Launch checklist' })
    const doc = replicas.snapshot().contents.get(contentId)
    expect(doc?.title).toBe('Launch checklist')
    expect(doc?.blocks).toEqual({})
    expect(doc?.tag_ids).toEqual([])
  })

  it('sends a new content doc whole, with a scalar kind and a UUIDv7 id', () => {
    const { replicas } = loaded()
    const id = replicas.createContent({ kind: 'postit', text: 'new' })
    const pending = replicas.pending()
    expect(pending.map((p) => p.docId)).toEqual([id])
    const sent = A.load<ContentDoc>(pending[0].bytes)
    expect(contentKind(sent)).toBe('postit')
    expect(A.isImmutableString(sent.kind)).toBe(true) // a scalar, which the core can read
    expect(postitText(sent)).toBe('new')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('shows a change at once and sends only the new changes', () => {
    const { replicas, contentId } = loaded()
    const before = replicas.snapshot()
    replicas.changeContent(contentId, setText('edited'))
    expect(replicas.snapshot()).not.toBe(before)
    expect(postitText(replicas.snapshot().contents.get(contentId))).toBe('edited')

    const pending = replicas.pending()
    expect(pending.map((p) => p.docId)).toEqual([contentId])
    // The core's copy (the doc as loaded) plus the bytes reaches the UI's state.
    const core = A.loadIncremental(A.clone(before.contents.get(contentId)!), pending[0].bytes)
    expect(postitText(core)).toBe('edited')
  })

  it('keeps unacknowledged changes for the next send, and drops acknowledged ones', () => {
    const { replicas, contentId } = loaded()
    replicas.changeContent(contentId, setText('one'))
    const failed = replicas.pending()
    replicas.changeContent(contentId, setText('two'))
    const retry = replicas.pending()
    expect(retry[0].bytes.length).toBeGreaterThan(failed[0].bytes.length)

    replicas.ack(failed)
    const after = replicas.pending()
    expect(after).toHaveLength(1)
    expect(after[0].bytes.length).toBeLessThan(retry[0].bytes.length)
    replicas.ack(after)
    expect(replicas.pending()).toEqual([])
  })

  it('notifies subscribers and the content’s own listeners on change', () => {
    const { replicas, contentId } = loaded()
    const all = vi.fn()
    const one = vi.fn()
    replicas.subscribe(all)
    const stop = replicas.subscribeContent(contentId, one)
    replicas.changeContent(contentId, setText('edited'))
    expect(all).toHaveBeenCalledTimes(1)
    expect(one).toHaveBeenCalledTimes(1)
    stop()
    replicas.changeContent(contentId, setText('again'))
    expect(one).toHaveBeenCalledTimes(1)
    expect(() => replicas.changeContent('missing', setText('x'))).toThrow(/not on this board/)
  })

  it('keeps newer UI edits pending when a poll beats the save acknowledgement', () => {
    const { replicas, contentId } = loaded()
    const initial = replicas.snapshot().contents.get(contentId)!
    const peer = A.change(A.clone(initial), (doc) => {
      doc.title = 'peer'
    })

    replicas.changeContent(contentId, setText('one'))
    const sent = replicas.pending()
    replicas.changeContent(contentId, setText('two'))
    const remote = { docId: contentId, bytes: A.saveSince(peer, A.getHeads(initial)) }
    replicas.receive([remote])
    replicas.ack(sent)

    const merged = replicas.snapshot()
    expect(merged.contents.get(contentId)).toMatchObject({ text: 'two', title: 'peer' })
    const core = A.loadIncremental(peer, sent[0].bytes)
    const [remaining] = replicas.pending()
    expect(remaining.bytes).toEqual(A.saveSince(merged.contents.get(contentId)!, A.getHeads(core)))

    replicas.ack([remaining])
    replicas.receive([remote])
    expect(replicas.pending()).toEqual([])
    expect(replicas.snapshot()).toBe(merged)
  })

  it('takes newly referenced content from a poll whole, and sends only later edits', () => {
    const { replicas } = loaded()
    const contentId = uuidv7()
    const peerContent = A.from<ContentDoc>({ kind: scalar('postit'), text: 'Gift wrap options' })
    const published = vi.fn()
    replicas.subscribe(published)

    replicas.receive([{ docId: contentId, bytes: A.save(peerContent) }])

    expect(published).toHaveBeenCalledTimes(1)
    expect(postitText(replicas.snapshot().contents.get(contentId))).toBe('Gift wrap options')
    expect(replicas.pending()).toEqual([])

    replicas.changeContent(contentId, (content) => {
      A.splice(content, ['text'], 17, 0, '!')
    })
    expect(postitText(replicas.snapshot().contents.get(contentId))).toBe('Gift wrap options!')
    expect(replicas.pending().map((pending) => pending.docId)).toEqual([contentId])
  })

  it('archives and restores content docs, skipping ones not here or already in that state', () => {
    const { replicas, contentId } = loaded()
    replicas.archiveContents([contentId, 'missing'], 1_700)
    expect(replicas.isArchived(contentId)).toBe(true)
    const archived = replicas.snapshot()
    replicas.archiveContents([contentId], 1_800)
    expect(replicas.snapshot()).toBe(archived)
    replicas.restoreContents([contentId, 'missing'])
    expect(replicas.isArchived(contentId)).toBe(false)
  })

  it('promotes a post-it’s content to a document only once', () => {
    const { replicas, contentId } = loaded()
    expect(replicas.promotePostit(contentId)).toBe(true)
    expect(contentKind(replicas.snapshot().contents.get(contentId))).toBe('doc')
    expect(replicas.promotePostit(contentId)).toBe(false)
    expect(replicas.promotePostit('missing')).toBe(false)
  })

  it('round-trips large blobs through base64', () => {
    const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 256)
    expect(fromBase64(toBase64(bytes))).toEqual(bytes)
  })
})

it('merges a post-it textarea edit with a concurrent edit to the same text object', () => {
  const { replicas, contentId } = loaded()
  const peer = A.clone(replicas.snapshot().contents.get(contentId)!)
  replicas.updatePostit(contentId, 'hello from UI')
  const remote = A.change(peer, (doc) => A.splice(doc, ['text'], 0, 0, 'MCP says '))
  const [{ bytes }] = replicas.pending()
  const merged = A.loadIncremental(remote, bytes)
  expect(postitText(merged)).toBe('MCP says hello from UI')
})
