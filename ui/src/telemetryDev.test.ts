import { describe, expect, it } from 'vitest'
import { summarizeFrames } from './telemetryDev'

describe('summarizeFrames', () => {
  it('returns nothing for an empty window', () => {
    expect(summarizeFrames([])).toBeNull()
  })

  it('reports median, p95 and the share of frames over the 60 fps budget', () => {
    const deltas = [...Array<number>(90).fill(16), ...Array<number>(10).fill(40)]
    expect(summarizeFrames(deltas)).toEqual({ frames: 100, median_ms: 16, p95_ms: 40, over_budget_pct: 10 })
  })
})
