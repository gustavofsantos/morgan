const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'
const BASE = DIGITS.length

const digit = (key: string, at: number) => Math.max(DIGITS.indexOf(key[at] ?? '0'), 0)

/** A key after `low` and before `high`, as the Rust core's `between`: tasks sort by these. */
export function between(low: string | null, high: string | null): string {
  const lowKey = low ?? ''
  let bound = high
  let key = ''
  for (let at = 0; ; at += 1) {
    const a = digit(lowKey, at)
    if (bound != null && at >= Math.max(bound.length, lowKey.length)) bound = null
    const b = bound == null ? BASE : digit(bound, at)
    if (b > a + 1) return key + DIGITS[Math.floor((a + b) / 2)]
    key += DIGITS[a]
    if (b === a + 1) bound = null
  }
}
