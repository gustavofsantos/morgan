import { describe, expect, it } from 'vitest'

import { ago } from './time'

describe('ago', () => {
  const now = Date.UTC(2026, 11, 12, 12)
  const min = 60_000
  it.each([
    [0, 'agora'], [12 * min, 'há 12 min'], [3 * 60 * min, 'há 3 h'], [30 * 60 * min, 'ontem'],
    [4 * 1440 * min, 'há 4 dias'], [8 * 1440 * min, 'há 1 semana'], [15 * 1440 * min, 'há 2 semanas'],
  ])('%i ms ago is %s', (gap, text) => {
    expect(ago(now - gap, now)).toBe(text)
  })
  it('gives a date past a month', () => {
    expect(ago(now - 90 * 1440 * min, now)).toMatch(/2026/)
  })
})
