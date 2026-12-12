const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "agora", "há 12 min", "há 3 h", "ontem", "há 4 dias", "há 2 semanas", or a date. */
export function ago(at: number, now: number = Date.now()): string {
  const gap = Math.max(0, now - at)
  if (gap < MINUTE) return 'agora'
  if (gap < HOUR) return `há ${Math.floor(gap / MINUTE)} min`
  if (gap < DAY) return `há ${Math.floor(gap / HOUR)} h`
  if (gap < 2 * DAY) return 'ontem'
  if (gap < 7 * DAY) return `há ${Math.floor(gap / DAY)} dias`
  if (gap < 30 * DAY) {
    const weeks = Math.floor(gap / (7 * DAY))
    return weeks === 1 ? 'há 1 semana' : `há ${weeks} semanas`
  }
  return new Date(at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })
}
