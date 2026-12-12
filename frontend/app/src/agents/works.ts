import type { Event, Work } from '@morgan/protocol'

/** An agent's work in progress, with what it wrote so far. */
export interface Tracked { work: Work; notes: string[]; changes: string[] }

/** Open works by id. */
export type Tracking = Record<string, Tracked>

/** A work that started, or one the daemon lists as open. */
export function started(tracking: Tracking, work: Work): Tracking {
  if (work.endedAt != null || tracking[work.id] != null) return tracking
  return { ...tracking, [work.id]: { work, notes: [], changes: [] } }
}

/** Keeps what the app knew of works still open, drops the ones that ended while it was away. */
export function reconcile(tracking: Tracking, open: Work[]): Tracking {
  return open.reduce((next, work) => (tracking[work.id] == null ? started(next, work) : { ...next, [work.id]: tracking[work.id] }), {} as Tracking)
}

/** Notes down a change made inside an open work. */
export function wrote(tracking: Tracking, event: Event): Tracking {
  const id = event.change.work
  const tracked = id == null ? undefined : tracking[id]
  if (id == null || tracked == null) return tracking
  const notes = [...new Set([...tracked.notes, ...event.notes])]
  return { ...tracking, [id]: { ...tracked, notes, changes: [...tracked.changes, event.change.id] } }
}

export function ended(tracking: Tracking, id: string): Tracking {
  const { [id]: _gone, ...rest } = tracking
  return rest
}

/** Notes an agent wrote in a work still open: they show "Agente editando". */
export const editingNotes = (tracking: Tracking): ReadonlySet<string> =>
  new Set(Object.values(tracking).flatMap((tracked) => tracked.notes))

/** Boards with an agent writing: they show the orange dot. */
export const busyBoards = (tracking: Tracking): ReadonlySet<string> =>
  new Set(Object.values(tracking).map((tracked) => tracked.work.board))

/** "Claude Code alterou 3 notas", or null when the work changed nothing. */
export function summary(tracked: Tracked): string | null {
  if (tracked.changes.length === 0) return null
  const { author } = tracked.work
  const name = author.kind === 'agent' ? author.name : 'Um agente'
  const count = tracked.notes.length
  if (count === 0) return `${name} alterou o quadro`
  return `${name} alterou ${count} ${count === 1 ? 'nota' : 'notas'}`
}
