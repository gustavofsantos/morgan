const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "just now", "12 min ago", "3 h ago", "yesterday", "4 days ago", "2 weeks ago", or a date. */
export function ago(at: number, now: number = Date.now()): string {
  const gap = Math.max(0, now - at)
  if (gap < MINUTE) return 'just now'
  if (gap < HOUR) return `${Math.floor(gap / MINUTE)} min ago`
  if (gap < DAY) return `${Math.floor(gap / HOUR)} h ago`
  if (gap < 2 * DAY) return 'yesterday'
  if (gap < 7 * DAY) return `${Math.floor(gap / DAY)} days ago`
  if (gap < 30 * DAY) {
    const weeks = Math.floor(gap / (7 * DAY))
    return weeks === 1 ? '1 week ago' : `${weeks} weeks ago`
  }
  return new Date(at).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
}
