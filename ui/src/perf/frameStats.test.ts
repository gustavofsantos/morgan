import { describe, expect, it } from 'vitest'
import { FRAME_BUDGET_MS, formatFrameSummary, summarizeFrames } from './frameStats'

describe('summarizeFrames', () => {
  it('returns nothing for an empty window', () => {
    expect(summarizeFrames([])).toBeNull()
  })

  it('reports median, p95 and the share of frames over the 60 fps budget', () => {
    const deltas = [...Array<number>(90).fill(16), ...Array<number>(10).fill(40)]
    expect(summarizeFrames(deltas)).toEqual({ frames: 100, median_ms: 16, p95_ms: 40, over_budget_pct: 10 })
  })

  it('does not count a frame exactly on the budget as over it', () => {
    expect(summarizeFrames([FRAME_BUDGET_MS, FRAME_BUDGET_MS, 17])).toMatchObject({ over_budget_pct: 33.33 })
  })
})

describe('formatFrameSummary', () => {
  it('formats one overlay line', () => {
    expect(formatFrameSummary({ frames: 120, median_ms: 8.2, p95_ms: 14.1, over_budget_pct: 0 })).toBe(
      '120 frames · median 8.2 ms · p95 14.1 ms · 0% over 16.7 ms',
    )
  })
})
