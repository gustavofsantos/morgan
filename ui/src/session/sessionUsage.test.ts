import { describe, expect, it } from 'vitest'
import { compactTokens, tokenSummary } from './sessionUsage'

describe('compactTokens', () => {
  it('reads small counts as they are and large ones in k and M', () => {
    expect(compactTokens(0)).toBe('0')
    expect(compactTokens(950)).toBe('950')
    expect(compactTokens(1_000)).toBe('1k')
    expect(compactTokens(1_234)).toBe('1.23k')
    expect(compactTokens(12_400)).toBe('12.4k')
    expect(compactTokens(999_949)).toBe('999.9k')
    expect(compactTokens(1_250_000)).toBe('1.25M')
    expect(compactTokens(20_000_000)).toBe('20M')
  })
})

describe('tokenSummary', () => {
  it('shows nothing before the first request', () => {
    expect(tokenSummary(null)).toBeNull()
    expect(tokenSummary({ input_tokens: 0, output_tokens: 0, cached_input_tokens: 0, reasoning_tokens: 0, requests: 0 })).toBeNull()
  })

  it('counts input and output, and details the cached input and requests', () => {
    expect(tokenSummary({ input_tokens: 12_000, output_tokens: 400, cached_input_tokens: 8_100, reasoning_tokens: 90, requests: 3 })).toEqual({
      label: '12.4k tokens',
      detail: '12,000 input (8,100 cached) · 400 output · 3 requests',
    })
    expect(tokenSummary({ input_tokens: 800, output_tokens: 20, cached_input_tokens: 0, reasoning_tokens: 0, requests: 1 })?.detail).toBe('800 input · 20 output · 1 request')
  })
})
