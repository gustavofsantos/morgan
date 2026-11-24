import { describe, expect, it } from 'vitest'
import { CLIP_CHARS, CLIP_LINES, SUMMARY_CHARS, clip, describeTool, formatPayload, oneLine, partKey } from './toolLines'

const ok = (value: unknown) => ({ Success: value })

describe('one line per call', () => {
  it('names what a read read, once it has the title', () => {
    expect(describeTool('doc.read', { doc_id: 'd1' }, ok({ title: 'Launch checklist' }), 'done')).toEqual({ text: 'Read Launch checklist', view: 'context' })
    expect(describeTool('doc.read', { doc_id: 'd1' }, null, 'running')).toEqual({ text: 'Reading a document', view: 'context' })
    expect(describeTool('doc.read', { doc_id: 'd1' }, ok({ title: '  ' }), 'done').text).toBe('Read a document')
    expect(describeTool('board.read', {}, ok({ title: 'Summer sale launch' }), 'done').text).toBe('Read Summer sale launch')
    expect(describeTool('boards.list', {}, ok({ boards: [{}, {}, {}] }), 'done').text).toBe('Listed 3 boards')
    expect(describeTool('boards.list', {}, ok({ boards: [{}] }), 'done').text).toBe('Listed 1 board')
  })

  it('counts the blocks an edit touched, and says when some of it lost to a newer edit', () => {
    const replace = { op: 'replace_text' }
    const insert = { op: 'insert' }
    expect(describeTool('doc.patch', { ops: [replace, insert] }, ok({}), 'done')).toEqual({ text: 'Edited 2 blocks', view: 'changes' })
    expect(describeTool('doc.patch', { ops: [insert, insert, insert] }, ok({}), 'done').text).toBe('Added 3 blocks')
    expect(describeTool('doc.patch', { ops: [replace] }, ok({}), 'done').text).toBe('Edited 1 block')
    expect(describeTool('doc.patch', { ops: [replace, replace] }, ok({ conflicts: [{ block_id: 'b2' }] }), 'done').text).toBe('Edited 2 blocks, 1 conflict')
    expect(describeTool('doc.patch', { ops: [replace, replace] }, ok({ conflicts: [{}, {}] }), 'done').text).toBe('Edited 2 blocks, 2 conflicts')
    expect(describeTool('doc.patch', { ops: [replace, replace] }, null, 'running').text).toBe('Editing 2 blocks')
    expect(describeTool('doc.patch', {}, null, 'running').text).toBe('Editing a document')
  })

  it('does not claim success for a call that failed or never answered', () => {
    const failed = { Error: 'no' }
    expect(describeTool('doc.patch', { ops: [{ op: 'replace_text' }] }, failed, 'error').text).toBe('Editing 1 block')
    expect(describeTool('postit.create', { text: 'Check stock' }, null, 'interrupted').text).toBe('Adding a post-it')
    expect(describeTool('postit.create', { text: 'Check stock' }, ok({}), 'done').text).toBe('Added a post-it: Check stock')
  })

  it('puts edits under Changes and reads under Context', () => {
    const view = (name: string, args: unknown = {}) => describeTool(name, args, ok({}), 'done').view
    for (const name of ['doc.patch', 'doc.comment', 'doc.reply', 'doc.resolve', 'node.create', 'postit.create', 'postit.promote', 'todo.create', 'todo.add', 'todo.update', 'node.move', 'connection.create', 'boards.create', 'boards.rename', 'boards.pin', 'boards.archive', 'boards.unarchive', 'boards.duplicate']) {
      expect(view(name), name).toBe('changes')
    }
    for (const name of ['board.read', 'boards.list', 'doc.read', 'todo.read', 'doc.presence', 'knowledge.search']) expect(view(name), name).toBe('context')
    expect(view('doc.set_presence')).toBeNull()
  })

  it('words the todo list tools (#167)', () => {
    const line = (name: string, args: unknown = {}) => describeTool(name, args, ok({}), 'done').text
    expect(line('todo.create')).toBe('Added a todo list')
    expect(line('todo.add', { items: ['a', 'b'] })).toBe('Added 2 todo items')
    expect(line('todo.add', { items: ['a'] })).toBe('Added 1 todo item')
    expect(line('todo.update')).toBe('Updated a todo item')
    expect(line('todo.read')).toBe('Read a todo list')
  })

  it('words each remaining tool, with the choices its arguments make', () => {
    const text = (name: string, args: unknown = {}, result: unknown = {}, status: 'done' | 'running' = 'done') => describeTool(name, args, status === 'running' ? null : ok(result), status).text
    expect(text('knowledge.search', { query: 'returns' }, { items: [{}, {}] })).toBe('Searched for returns: 2 items')
    expect(text('knowledge.search', {}, {})).toBe('Searched the library')
    expect(text('knowledge.search', { query: 'returns' }, {}, 'running')).toBe('Searching for returns')
    expect(text('node.create', { kind: 'doc' })).toBe('Added a document')
    expect(text('node.create', { kind: 'postit' })).toBe('Added a post-it')
    expect(text('node.create', { content_id: 'c1' })).toBe('Placed a document on the board')
    expect(text('postit.create', { text: '' })).toBe('Added a post-it')
    expect(text('postit.promote')).toBe('Turned a post-it into a document')
    expect(text('node.move')).toBe('Moved a node')
    expect(text('connection.create')).toBe('Connected two nodes')
    expect(text('doc.comment')).toBe('Commented on a document')
    expect(text('doc.reply')).toBe('Replied to a comment')
    expect(text('doc.resolve', { resolved: true })).toBe('Resolved a comment')
    expect(text('doc.resolve', { resolved: false })).toBe('Reopened a comment')
    expect(text('doc.presence')).toBe('Checked who is editing')
    expect(text('doc.set_presence')).toBe('Showed a cursor')
    expect(text('boards.create', {}, { title: 'Returns and exchanges flow' })).toBe('Created Returns and exchanges flow')
    expect(text('boards.create')).toBe('Created a board')
    expect(text('boards.rename', { title: 'Peak season retro' })).toBe('Renamed a board to Peak season retro')
    expect(text('boards.rename')).toBe('Renamed a board')
    expect(text('boards.pin', { pinned: true })).toBe('Pinned a board')
    expect(text('boards.pin', { pinned: false })).toBe('Unpinned a board')
    expect(text('boards.archive')).toBe('Archived a board')
    expect(text('boards.unarchive')).toBe('Restored a board')
    expect(text('boards.duplicate', {}, { title: 'Checkout redesign copy' })).toBe('Copied a board as Checkout redesign copy')
    expect(text('boards.duplicate')).toBe('Copied a board')
  })

  it('shows a tool it does not know by its name, cut to one line', () => {
    expect(describeTool('inventory.check', {}, ok({}), 'done')).toEqual({ text: 'inventory.check', view: null })
    expect(describeTool('', {}, null, 'running').text).toBe('Tool call')
    const long = describeTool(`x${'y'.repeat(200)}`, {}, null, 'running').text
    expect(long.length).toBe(SUMMARY_CHARS)
    expect(long.endsWith('…')).toBe(true)
  })

  it('keeps someone else\'s text to one line', () => {
    expect(oneLine('  Launch\n\n  checklist\t(draft) ')).toBe('Launch checklist (draft)')
    expect(oneLine('a'.repeat(SUMMARY_CHARS))).toHaveLength(SUMMARY_CHARS)
    expect(oneLine('a'.repeat(SUMMARY_CHARS + 1))).toHaveLength(SUMMARY_CHARS)
    expect(describeTool('doc.read', {}, ok({ title: `Multi\nline ${'title '.repeat(30)}` }), 'done').text).not.toContain('\n')
  })

  it('reads arguments that are not objects as having no fields', () => {
    expect(describeTool('doc.patch', 'oops', null, 'running').text).toBe('Editing a document')
    expect(describeTool('doc.patch', [1], null, 'running').text).toBe('Editing a document')
    expect(describeTool('doc.read', null, ok(7), 'done').text).toBe('Read a document')
  })
})

describe('payload text', () => {
  it('shows text as it is and anything else as indented JSON', () => {
    expect(formatPayload('plain text')).toBe('plain text')
    expect(formatPayload({ doc_id: 'd1', ops: [1] })).toBe('{\n  "doc_id": "d1",\n  "ops": [\n    1\n  ]\n}')
    expect(formatPayload(undefined)).toBe('')
    expect(formatPayload(42)).toBe('42')
  })

  it('clips long text by characters or by lines and says how much is hidden', () => {
    expect(clip('short')).toEqual({ shown: 'short', hidden: 0 })
    const long = 'a'.repeat(CLIP_CHARS + 100)
    expect(clip(long)).toEqual({ shown: 'a'.repeat(CLIP_CHARS), hidden: 100 })
    const lines = Array.from({ length: CLIP_LINES + 5 }, (_, index) => `line ${index}`).join('\n')
    const cut = clip(lines)
    expect(cut.shown.split('\n')).toHaveLength(CLIP_LINES)
    expect(cut.shown + lines.slice(cut.shown.length).slice(0, cut.hidden)).toBe(lines.slice(0, cut.shown.length + cut.hidden))
    expect(cut.hidden).toBe(lines.length - cut.shown.length)
    expect(clip('a'.repeat(CLIP_CHARS))).toEqual({ shown: 'a'.repeat(CLIP_CHARS), hidden: 0 })
    expect(clip('x\ny\nz', 100, 2)).toEqual({ shown: 'x\ny', hidden: 2 })
  })

  it('names a clipped text by call and part', () => {
    expect(partKey('c1', 'result')).toBe('c1:result')
    expect(partKey('c1', 'error')).not.toBe(partKey('c1', 'arguments'))
  })
})
