import type { Board, Task } from '@morgan/protocol'

/** A task's lifetime, on its page only: its age, which stops once it is closed, and how long it has been in its status. */

const DAY = 86_400_000

const days = (from: number, to: number) => Math.max(0, Math.floor((to - from) / DAY))

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export const day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** "Lifetime 14 days · 2 days in In Progress", or "Lifetime 9 days · Done Dec 12". */
export function lifeLine(task: Task, board: Board, now = Date.now()): string {
  const status = board.statuses.find((known) => known.id === task.status)?.name ?? task.status
  const life = `Lifetime ${plural(days(task.createdAt, task.closedAt ?? now), 'day')}`
  if (task.closedAt != null) return `${life} · ${status} ${day(task.closedAt)}`
  return `${life} · ${plural(days(task.statusAt, now), 'day')} in ${status}`
}
