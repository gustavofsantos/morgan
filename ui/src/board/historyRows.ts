// What the History panel shows for a page of entries: one group per day, newest first, each row the
// time and "<writer> <summary>" ("Maya moved 12 items"). Pure, so the panel only renders.
import type { HistoryEntry } from './core'

export type HistoryRow = { entry: HistoryEntry; time: string; text: string }
export type HistoryGroup = { label: string; rows: HistoryRow[] }

const DAY_MS = 24 * 60 * 60 * 1000

const dayStart = (ms: number) => {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** "Today", "Yesterday", or the date ("Mon, Nov 21"; the year too when it is not this year's). */
export function dayLabel(ts: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(ts)) / DAY_MS)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear()
  return new Date(ts).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** The time of day, "14:32". */
export const timeOfDay = (ts: number) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** The sentence a row reads: the writer's name, then what the batch did. */
export const entryText = (entry: HistoryEntry) => `${entry.writer.name} ${entry.summary}`

/** When a version was, for the "Viewing" banner: "Today 14:32", "Yesterday 09:05", "Mon, Nov 21 18:00". */
export const versionLabel = (entry: HistoryEntry, now: number) => `${dayLabel(entry.ts, now)} ${timeOfDay(entry.ts)}`

/** Groups entries (already newest first) by day. */
export function historyGroups(entries: readonly HistoryEntry[], now: number): HistoryGroup[] {
  const groups: HistoryGroup[] = []
  for (const entry of entries) {
    const label = dayLabel(entry.ts, now)
    const row = { entry, time: timeOfDay(entry.ts), text: entryText(entry) }
    const last = groups.at(-1)
    if (last?.label === label) last.rows.push(row)
    else groups.push({ label, rows: [row] })
  }
  return groups
}
