import { describe, expect, it } from 'vitest'

import { ago } from './time'

describe('ago', () => {
  const now = Date.UTC(2026, 11, 12, 12)
  const min = 60_000
  it.each([
    [0, 'just now'], [12 * min, '12 min ago'], [3 * 60 * min, '3 h ago'], [30 * 60 * min, 'yesterday'],
    [4 * 1440 * min, '4 days ago'], [8 * 1440 * min, '1 week ago'], [15 * 1440 * min, '2 weeks ago'],
  ])('%i ms ago is %s', (gap, text) => {
    expect(ago(now - gap, now)).toBe(text)
  })
  it('gives a date past a month', () => {
    expect(ago(now - 90 * 1440 * min, now)).toMatch(/2026/)
  })
})
