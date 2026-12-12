import type { Morgan } from '@morgan/client'
import type { Note } from '@morgan/protocol'
import { fromPromise } from 'xstate'

import type { Change } from './content'
import { enqueue, isTemporary } from './content'
import type { WhiteboardContext, Write } from './types'

type Ctx = WhiteboardContext

export interface WriteInput { morgan: Morgan; boardId: string; write: Write; ids: Record<string, string>; undo: string[]; redo: string[] }

/** What a write did: its change, and the note it created. */
export interface Written { change: string | null; note: Note | null }

const real = (ids: Record<string, string>, id: string) => ids[id] ?? id

function address(ids: Record<string, string>, uri: string): string {
  const [, kind, id] = /^morgan:\/\/(\w+)\/(.+)$/.exec(uri) ?? []
  return id == null ? uri : `morgan://${kind}/${real(ids, id)}`
}

async function run(input: WriteInput): Promise<Written> {
  const { morgan, write, ids } = input
  switch (write.op) {
    case 'create': {
      const { value, change } = await morgan.createNote(input.boardId, write.note)
      return { change: change.id, note: value }
    }
    case 'update': return { change: (await morgan.updateNote(real(ids, write.id), write.patch)).change.id, note: null }
    case 'line': {
      const { change } = await morgan.createLine(input.boardId, real(ids, write.from), real(ids, write.to))
      return { change: change.id, note: null }
    }
    case 'archive': return { change: (await morgan.archive(address(ids, write.uri))).change.id, note: null }
    case 'undo': {
      const stack = write.from === 'undo' ? input.undo : input.redo
      const target = stack.at(-1)
      if (target == null) return { change: null, note: null }
      return { change: (await morgan.undo(target)).change.id, note: null }
    }
  }
}

export const runWrite = fromPromise(({ input }: { input: WriteInput }) => run(input))

/** Undo and Redo go through the queue, so they apply after the writes before them. */
export function undo(ctx: Ctx, from: 'undo' | 'redo'): Change {
  const queued = ctx.queue.filter((write) => write.op === 'undo' && write.from === from).length
  const stack = from === 'undo' ? ctx.undo : ctx.redo
  if (stack.length <= queued) return {}
  return enqueue(ctx, { op: 'undo', from })
}

/** Writes still queued that touch a note, so its pending edits stay until the last one lands. */
function touches(queue: Write[], id: string): boolean {
  return queue.some((write) => (write.op === 'update' && write.id === id) || (write.op === 'archive' && write.uri.endsWith(`/${id}`)))
}

function settled(ctx: Ctx, rest: Write[], id: string): Change {
  if (touches(rest, id)) return {}
  const { [id]: _done, ...pending } = ctx.pending
  return { pending }
}

/** The first write in the queue landed. */
export function written(ctx: Ctx, output: Written): Change {
  const [write, ...queue] = ctx.queue
  const change = output.change
  const base: Change = { queue }
  if (write == null) return base
  if (write.op === 'undo') return { ...base, ...stacks(ctx, write.from, change) }
  const undo = change == null ? ctx.undo : [...ctx.undo, change]
  if (write.op === 'create' && output.note != null) return { ...base, undo, ...created(ctx, write.tmp, output.note) }
  if (write.op === 'update') return { ...base, undo, ...settled(ctx, queue, real(ctx.ids, write.id)) }
  if (write.op === 'archive') {
    const id = write.uri.split('/').at(-1) ?? ''
    return { ...base, undo, ...settled(ctx, queue, real(ctx.ids, id)) }
  }
  return { ...base, undo }
}

function stacks(ctx: Ctx, from: 'undo' | 'redo', change: string | null): Change {
  if (change == null) return {}
  if (from === 'undo') return { undo: ctx.undo.slice(0, -1), redo: [...ctx.redo, change] }
  return { redo: ctx.redo.slice(0, -1), undo: [...ctx.undo, change] }
}

/** A note created under a temporary id takes its real one everywhere. */
function created(ctx: Ctx, tmp: string, note: Note): Change {
  const shown = ctx.notes[tmp]
  const { [tmp]: _tmp, ...notes } = ctx.notes
  const selected = ctx.selected?.id === tmp ? { kind: 'note' as const, id: note.id } : ctx.selected
  const draft = ctx.draft?.id === tmp ? { ...ctx.draft, id: note.id } : ctx.draft
  const height = ctx.heights[tmp]
  const { [tmp]: carried, ...pending } = ctx.pending
  return {
    ids: { ...ctx.ids, [tmp]: note.id },
    pending: carried === undefined ? pending : { ...pending, [note.id]: carried },
    notes: shown == null ? notes : { ...notes, [note.id]: { ...note, x: shown.x, y: shown.y, w: shown.w, h: shown.h, color: shown.color } },
    heights: height == null ? ctx.heights : { ...ctx.heights, [note.id]: height },
    selected,
    draft,
  }
}

/** The first write failed: drop it and its temporary note; the board is read again. */
export function failed(ctx: Ctx): Change {
  const [write, ...queue] = ctx.queue
  if (write?.op !== 'create') return { queue, pending: {} }
  const { [write.tmp]: _tmp, ...notes } = ctx.notes
  return { queue: queue.filter((next) => !mentions(next, write.tmp)), notes, pending: {} }
}

function mentions(write: Write, tmp: string): boolean {
  if (write.op === 'line') return write.from === tmp || write.to === tmp
  if (write.op === 'update') return write.id === tmp
  return write.op === 'archive' && write.uri.endsWith(`/${tmp}`)
}

export { isTemporary }
