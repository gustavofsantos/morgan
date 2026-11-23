// How a session's token totals read in the composer: a short count, and the breakdown for its
// tooltip. Provider-neutral: the plan link next to it comes from the connection.
import type { SessionUsage } from './sessionCore'

const exact = new Intl.NumberFormat('en-US')

/** 950 → "950", 12 400 → "12.4k", 1 250 000 → "1.25M". */
export function compactTokens(count: number): string {
  if (count < 1_000) return String(count)
  if (count < 1_000_000) return `${trim(count / 1_000, count < 10_000 ? 2 : 1)}k`
  return `${trim(count / 1_000_000, 2)}M`
}

function trim(value: number, digits: number): string {
  return String(Number(value.toFixed(digits)))
}

export type TokenSummary = { label: string; detail: string }

/** Nothing before the session's first request. */
export function tokenSummary(usage: SessionUsage | null): TokenSummary | null {
  if (!usage || usage.requests === 0) return null
  const total = usage.input_tokens + usage.output_tokens
  const cached = usage.cached_input_tokens > 0 ? ` (${exact.format(usage.cached_input_tokens)} cached)` : ''
  const requests = usage.requests === 1 ? '1 request' : `${exact.format(usage.requests)} requests`
  return {
    label: `${compactTokens(total)} tokens`,
    detail: `${exact.format(usage.input_tokens)} input${cached} · ${exact.format(usage.output_tokens)} output · ${requests}`,
  }
}
